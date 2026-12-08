import { ConfigModule } from '@nestjs/config';
import { Readable } from 'stream';
import storageConfig from '../config/storage.config';

/** Global config for test modules that import `StorageModule`. */
export const storageTestConfigModule = ConfigModule.forRoot({
  isGlobal: true,
  ignoreEnvFile: true,
  load: [storageConfig],
});

/**
 * Presigned URLs must be reachable from the test process, which runs inside
 * the Compose network — sign them against the internal endpoint.
 */
export function useInternalEndpointForPresignedUrls(): void {
  process.env.S3_PUBLIC_ENDPOINT =
    process.env.S3_ENDPOINT ?? 'http://minio:9000';
}

export async function putPart(url: string, body: Buffer): Promise<string> {
  const res = await fetch(url, { method: 'PUT', body: new Uint8Array(body) });
  if (!res.ok) {
    throw new Error(
      `Part upload failed with ${res.status}: ${await res.text()}`,
    );
  }
  const etag = res.headers.get('etag');
  if (!etag) {
    throw new Error('Part upload response has no ETag header');
  }
  return etag;
}

export async function readStream(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}
