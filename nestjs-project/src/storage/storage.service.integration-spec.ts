import { randomBytes, randomUUID } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { InvalidUploadPartsException } from '../common/exceptions/domain.exception';
import {
  putPart,
  readStream,
  storageTestConfigModule,
  useInternalEndpointForPresignedUrls,
} from '../test/storage';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

describe('StorageService (integration — MinIO)', () => {
  let module: TestingModule;
  let storage: StorageService;

  beforeAll(async () => {
    useInternalEndpointForPresignedUrls();
    module = await Test.createTestingModule({
      imports: [storageTestConfigModule, StorageModule],
    }).compile();
    await module.init();
    storage = module.get(StorageService);
  });

  afterAll(async () => {
    await module.close();
  });

  const newKey = (): string => `tests/${randomUUID()}/original`;

  async function uploadViaPresignedParts(
    key: string,
    body: Buffer,
  ): Promise<{ uploadId: string; etag: string }> {
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    const [part] = await storage.presignUploadParts(key, uploadId, 1, 60);
    const etag = await putPart(part.url, body);
    return { uploadId, etag };
  }

  it('should provision the bucket on init (idempotent)', async () => {
    await expect(storage.ensureBucket()).resolves.toBeUndefined();
  });

  it('should return one presigned URL per part, numbered from 1', async () => {
    const key = newKey();
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

    const parts = await storage.presignUploadParts(key, uploadId, 3, 60);

    expect(parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
    expect(parts[0].url).toContain('partNumber=1');
    expect(parts[0].url).toContain(`uploadId=${encodeURIComponent(uploadId)}`);
  });

  it('should store an object uploaded through presigned part URLs', async () => {
    const key = newKey();
    const body = randomBytes(64 * 1024);
    const { uploadId, etag } = await uploadViaPresignedParts(key, body);

    await storage.completeMultipartUpload(key, uploadId, [
      { partNumber: 1, etag },
    ]);

    const info = await storage.headObject(key);
    expect(info.size).toBe(body.length);
    expect(info.contentType).toBe('video/mp4');

    const { stream } = await storage.getObjectStream(key);
    expect((await readStream(stream)).equals(body)).toBe(true);
  });

  it('should return exactly the requested byte range', async () => {
    const key = newKey();
    const body = randomBytes(4096);
    const { uploadId, etag } = await uploadViaPresignedParts(key, body);
    await storage.completeMultipartUpload(key, uploadId, [
      { partNumber: 1, etag },
    ]);

    const result = await storage.getObjectStream(key, { start: 100, end: 199 });

    expect(result.contentLength).toBe(100);
    expect(
      (await readStream(result.stream)).equals(body.subarray(100, 200)),
    ).toBe(true);
  });

  it('should raise InvalidUploadPartsException for a wrong ETag', async () => {
    const key = newKey();
    const { uploadId } = await uploadViaPresignedParts(key, randomBytes(1024));

    await expect(
      storage.completeMultipartUpload(key, uploadId, [
        { partNumber: 1, etag: '"00000000000000000000000000000000"' },
      ]),
    ).rejects.toThrow(InvalidUploadPartsException);
  });

  it('should write and read back a small object', async () => {
    const key = `tests/${randomUUID()}/thumbnail.jpg`;
    const body = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

    await storage.putObject(key, body, 'image/jpeg');

    const { stream, contentType } = await storage.getObjectStream(key);
    expect(contentType).toBe('image/jpeg');
    expect((await readStream(stream)).equals(body)).toBe(true);
  });

  it('should presign an internal GET URL readable over HTTP', async () => {
    const key = `tests/${randomUUID()}/blob`;
    const body = randomBytes(256);
    await storage.putObject(key, body, 'application/octet-stream');

    const url = await storage.presignInternalGetUrl(key, 60);
    const res = await fetch(url);

    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(body)).toBe(true);
  });
});
