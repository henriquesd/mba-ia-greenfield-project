import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { generateSampleVideo, isJpeg } from '../src/test/sample-video';
import {
  putPart,
  useInternalEndpointForPresignedUrls,
} from '../src/test/storage';
import { VideoStatus } from '../src/videos/entities/video.entity';
import { WorkerModule } from '../src/worker.module';

jest.setTimeout(120000);

const TEN_GB = 10737418240;
const PROCESSING_TIMEOUT_MS = 60000;
const POLL_INTERVAL_MS = 500;

describe('Videos (e2e)', () => {
  let app: INestApplication<App>;
  let worker: TestingModule;
  let dataSource: DataSource;
  let throttlerStorage: ThrottlerStorageService;
  let sampleVideo: Buffer;

  beforeAll(async () => {
    // The test process lives inside the Compose network: presigned part URLs
    // must point at the internal MinIO endpoint.
    useInternalEndpointForPresignedUrls();

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(
      new DomainExceptionFilter(),
      new ValidationExceptionFilter(),
    );
    await app.init();

    // Same code the `worker` container runs, booted in-process so the test
    // does not depend on that container being up.
    worker = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await worker.init();

    dataSource = moduleFixture.get(DataSource);
    throttlerStorage =
      moduleFixture.get<ThrottlerStorageService>(ThrottlerStorage);
    sampleVideo = await generateSampleVideo();
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    throttlerStorage.storage.clear();
  });

  let userCounter = 0;
  async function createAuthenticatedUser(): Promise<string> {
    const email = `video_e2e_${++userCounter}@example.com`;
    const password = 'password123';
    const authService = app.get(AuthService);
    const mailService = (authService as any).mailService;
    let confirmationToken = '';
    jest
      .spyOn(mailService, 'sendConfirmationEmail')
      .mockImplementationOnce((_e: string, _n: string, t: string) => {
        confirmationToken = t;
        return Promise.resolve();
      });

    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password })
      .expect(201);
    await request(app.getHttpServer())
      .get('/auth/confirm-email')
      .query({ token: confirmationToken })
      .expect(204);
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password })
      .expect(200);
    return res.body.access_token;
  }

  async function startUpload(
    token: string,
    content: Buffer,
    title = 'E2E clip',
  ): Promise<{ id: string; slug: string; partUrl: string }> {
    const res = await request(app.getHttpServer())
      .post('/videos')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title,
        file_name: 'e2e clip.mp4',
        file_size: content.length,
        content_type: 'video/mp4',
      })
      .expect(201);
    return {
      id: res.body.video.id,
      slug: res.body.video.slug,
      partUrl: res.body.upload.parts[0].url,
    };
  }

  async function uploadAndComplete(token: string, content: Buffer) {
    const upload = await startUpload(token, content);
    // Bytes go straight to storage — never through the API.
    const etag = await putPart(upload.partUrl, content);
    const res = await request(app.getHttpServer())
      .post(`/videos/${upload.id}/upload/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ parts: [{ part_number: 1, etag }] })
      .expect(202);
    expect(res.body.status).toBe(VideoStatus.PROCESSING);
    return upload;
  }

  async function waitForTerminalStatus(slug: string): Promise<any> {
    const deadline = Date.now() + PROCESSING_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const res = await request(app.getHttpServer()).get(`/videos/${slug}`);
      if (
        res.body.status === VideoStatus.READY ||
        res.body.status === VideoStatus.FAILED
      ) {
        return res.body;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
    throw new Error(`Video ${slug} was not processed in time`);
  }

  describe('POST /videos', () => {
    it('returns 401 without an access token', async () => {
      await request(app.getHttpServer())
        .post('/videos')
        .send({
          title: 't',
          file_name: 'a.mp4',
          file_size: 10,
          content_type: 'video/mp4',
        })
        .expect(401);
    });

    it('returns 400 for a file larger than 10GB', async () => {
      const token = await createAuthenticatedUser();

      const res = await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Too big',
          file_name: 'big.mp4',
          file_size: TEN_GB + 1,
          content_type: 'video/mp4',
        })
        .expect(400);

      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('returns 400 for a non-video content type', async () => {
      const token = await createAuthenticatedUser();

      await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Doc',
          file_name: 'doc.pdf',
          file_size: 100,
          content_type: 'application/pdf',
        })
        .expect(400);
    });

    it('accepts a 10GB declaration and splits it into part URLs', async () => {
      const token = await createAuthenticatedUser();

      const res = await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Huge',
          file_name: 'huge.mp4',
          file_size: TEN_GB,
          content_type: 'video/mp4',
        })
        .expect(201);

      const { part_size, parts } = res.body.upload;
      expect(parts).toHaveLength(Math.ceil(TEN_GB / part_size));
      expect(parts[0].part_number).toBe(1);
    });

    it('pre-registers the video as a draft with a unique slug', async () => {
      const token = await createAuthenticatedUser();

      const a = await startUpload(token, sampleVideo);
      const b = await startUpload(token, sampleVideo);

      expect(a.slug).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(a.slug).not.toBe(b.slug);
      const res = await request(app.getHttpServer())
        .get(`/videos/${a.slug}`)
        .expect(200);
      expect(res.body.status).toBe(VideoStatus.DRAFT);
    });
  });

  describe('full upload → processing → playback flow', () => {
    it('processes the video and serves stream, download and thumbnail', async () => {
      const token = await createAuthenticatedUser();
      const { slug } = await uploadAndComplete(token, sampleVideo);

      const video = await waitForTerminalStatus(slug);
      expect(video.status).toBe(VideoStatus.READY);
      expect(video.duration_seconds).toBeCloseTo(2, 0);
      expect(video.metadata.width).toBe(320);
      expect(video.has_thumbnail).toBe(true);

      const ranged = await request(app.getHttpServer())
        .get(`/videos/${slug}/stream`)
        .set('Range', 'bytes=0-99')
        .responseType('blob')
        .expect(206);
      expect(ranged.headers['content-range']).toBe(
        `bytes 0-99/${sampleVideo.length}`,
      );
      expect(ranged.headers['accept-ranges']).toBe('bytes');
      expect((ranged.body as Buffer).equals(sampleVideo.subarray(0, 100))).toBe(
        true,
      );

      const download = await request(app.getHttpServer())
        .get(`/videos/${slug}/download`)
        .responseType('blob')
        .expect(200);
      expect(download.headers['content-disposition']).toContain('attachment');
      expect((download.body as Buffer).equals(sampleVideo)).toBe(true);

      const thumbnail = await request(app.getHttpServer())
        .get(`/videos/${slug}/thumbnail`)
        .responseType('blob')
        .expect(200);
      expect(thumbnail.headers['content-type']).toBe('image/jpeg');
      expect(isJpeg(thumbnail.body as Buffer)).toBe(true);
    });

    it('marks a non-video upload as failed', async () => {
      const token = await createAuthenticatedUser();
      const { slug } = await uploadAndComplete(
        token,
        Buffer.from('this is not a video'),
      );

      const video = await waitForTerminalStatus(slug);

      expect(video.status).toBe(VideoStatus.FAILED);
      expect(video.failure_reason).toBeTruthy();
    });
  });

  describe('authorization and state rules', () => {
    it('returns 403 when completing another channel’s upload', async () => {
      const owner = await createAuthenticatedUser();
      const intruder = await createAuthenticatedUser();
      const { id } = await startUpload(owner, sampleVideo);

      const res = await request(app.getHttpServer())
        .post(`/videos/${id}/upload/complete`)
        .set('Authorization', `Bearer ${intruder}`)
        .send({ parts: [{ part_number: 1, etag: '"x"' }] })
        .expect(403);

      expect(res.body.error).toBe('VIDEO_ACCESS_DENIED');
    });

    it('returns 409 when completing an upload twice', async () => {
      const token = await createAuthenticatedUser();
      const { id } = await uploadAndComplete(token, sampleVideo);

      const res = await request(app.getHttpServer())
        .post(`/videos/${id}/upload/complete`)
        .set('Authorization', `Bearer ${token}`)
        .send({ parts: [{ part_number: 1, etag: '"x"' }] })
        .expect(409);

      expect(res.body.error).toBe('INVALID_VIDEO_STATE');
    });

    it('returns 409 for media of a video that is not ready', async () => {
      const token = await createAuthenticatedUser();
      const { slug } = await startUpload(token, sampleVideo);

      for (const path of ['stream', 'download', 'thumbnail']) {
        const res = await request(app.getHttpServer())
          .get(`/videos/${slug}/${path}`)
          .expect(409);
        expect(res.body.error).toBe('VIDEO_NOT_READY');
      }
    });

    it('returns 404 for an unknown slug', async () => {
      const res = await request(app.getHttpServer())
        .get('/videos/doesNotExis')
        .expect(404);

      expect(res.body.error).toBe('VIDEO_NOT_FOUND');
    });
  });
});
