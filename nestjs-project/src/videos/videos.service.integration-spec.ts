import { randomBytes } from 'crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { InvalidUploadPartsException } from '../common/exceptions/domain.exception';
import { cleanAllTables } from '../test/create-test-data-source';
import { putPart, useInternalEndpointForPresignedUrls } from '../test/storage';
import { createChannelOwner, videoInfrastructureImports } from '../test/videos';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import { PROCESS_VIDEO_JOB, VIDEO_PROCESSING_QUEUE } from './videos.constants';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

describe('VideosService (integration — DB, MinIO, Redis)', () => {
  let module: TestingModule;
  let service: VideosService;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let queue: Queue;
  let owner: User;

  beforeAll(async () => {
    useInternalEndpointForPresignedUrls();
    module = await Test.createTestingModule({
      imports: [...videoInfrastructureImports(), VideosModule],
    }).compile();
    await module.init();

    service = module.get(VideosService);
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
    queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
  }, 30000);

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    ({ user: owner } = await createChannelOwner(dataSource));
  });

  const body = randomBytes(32 * 1024);
  const createDto = {
    title: 'Integration clip',
    file_name: 'clip.mp4',
    content_type: 'video/mp4',
    file_size: body.length,
  };

  describe('initiateUpload', () => {
    it('should persist a draft with an open multipart upload', async () => {
      const session = await service.initiateUpload(owner.id, createDto);

      const persisted = await videoRepository.findOneByOrFail({
        id: session.video.id,
      });
      expect(persisted.status).toBe(VideoStatus.DRAFT);
      expect(persisted.upload_id).toBe(session.uploadId);
      expect(persisted.slug).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(session.parts).toHaveLength(1);
    });

    it('should hand out part URLs that storage accepts', async () => {
      const session = await service.initiateUpload(owner.id, createDto);

      await expect(putPart(session.parts[0].url, body)).resolves.toMatch(
        /^"[0-9a-f]+"$/,
      );
    });

    it('should give every video a distinct slug', async () => {
      const a = await service.initiateUpload(owner.id, createDto);
      const b = await service.initiateUpload(owner.id, createDto);

      expect(a.video.slug).not.toBe(b.video.slug);
    });
  });

  describe('completeUpload', () => {
    it('should move the video to processing and enqueue a job keyed by its id', async () => {
      const session = await service.initiateUpload(owner.id, createDto);
      const etag = await putPart(session.parts[0].url, body);

      await service.completeUpload(owner.id, session.video.id, {
        parts: [{ part_number: 1, etag }],
      });

      const persisted = await videoRepository.findOneByOrFail({
        id: session.video.id,
      });
      expect(persisted.status).toBe(VideoStatus.PROCESSING);
      expect(persisted.upload_id).toBeNull();
      expect(persisted.size_bytes).toBe(body.length);

      const job = await queue.getJob(session.video.id);
      expect(job?.name).toBe(PROCESS_VIDEO_JOB);
      expect(job?.data).toEqual({ videoId: session.video.id });
    });

    it('should keep the draft when the parts are invalid', async () => {
      const session = await service.initiateUpload(owner.id, createDto);
      await putPart(session.parts[0].url, body);

      await expect(
        service.completeUpload(owner.id, session.video.id, {
          parts: [
            { part_number: 1, etag: '"ffffffffffffffffffffffffffffffff"' },
          ],
        }),
      ).rejects.toThrow(InvalidUploadPartsException);

      const persisted = await videoRepository.findOneByOrFail({
        id: session.video.id,
      });
      expect(persisted.status).toBe(VideoStatus.DRAFT);
    });
  });
});
