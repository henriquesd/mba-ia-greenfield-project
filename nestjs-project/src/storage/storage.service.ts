import {
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Readable } from 'stream';
import { InvalidUploadPartsException } from '../common/exceptions/domain.exception';
import storageConfig from '../config/storage.config';
import {
  S3_CLIENT,
  S3_ERROR_NAMES,
  S3_PRESIGN_CLIENT,
} from './storage.constants';

export interface PresignedPart {
  partNumber: number;
  url: string;
}

export interface CompletedPart {
  partNumber: number;
  etag: string;
}

export interface ObjectInfo {
  size: number;
  contentType: string | undefined;
}

export interface ObjectStream {
  stream: Readable;
  contentLength: number;
  contentType: string | undefined;
}

function isS3Error(err: unknown, names: readonly string[]): boolean {
  return err instanceof Error && names.includes(err.name);
}

@Injectable()
export class StorageService implements OnModuleInit {
  constructor(
    @Inject(S3_CLIENT) private readonly s3: S3Client,
    @Inject(S3_PRESIGN_CLIENT) private readonly presignS3: S3Client,
    @Inject(storageConfig.KEY)
    private readonly config: ConfigType<typeof storageConfig>,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureBucket();
  }

  async ensureBucket(): Promise<void> {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.config.bucket }));
    } catch (err) {
      if (
        !isS3Error(err, [
          S3_ERROR_NAMES.NOT_FOUND,
          S3_ERROR_NAMES.NO_SUCH_BUCKET,
        ])
      ) {
        throw err;
      }
      await this.s3.send(
        new CreateBucketCommand({ Bucket: this.config.bucket }),
      );
    }
  }

  async createMultipartUpload(
    key: string,
    contentType: string,
  ): Promise<string> {
    const result = await this.s3.send(
      new CreateMultipartUploadCommand({
        Bucket: this.config.bucket,
        Key: key,
        ContentType: contentType,
      }),
    );
    if (!result.UploadId) {
      throw new Error(`Storage did not return an UploadId for ${key}`);
    }
    return result.UploadId;
  }

  async presignUploadParts(
    key: string,
    uploadId: string,
    partCount: number,
    expiresIn: number,
  ): Promise<PresignedPart[]> {
    const partNumbers = Array.from({ length: partCount }, (_, i) => i + 1);
    return Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await getSignedUrl(
          this.presignS3,
          new UploadPartCommand({
            Bucket: this.config.bucket,
            Key: key,
            UploadId: uploadId,
            PartNumber: partNumber,
          }),
          { expiresIn },
        ),
      })),
    );
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: CompletedPart[],
  ): Promise<void> {
    const sortedParts = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    try {
      await this.s3.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.config.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: sortedParts.map((part) => ({
              PartNumber: part.partNumber,
              ETag: part.etag,
            })),
          },
        }),
      );
    } catch (err) {
      if (isS3Error(err, S3_ERROR_NAMES.INVALID_UPLOAD_PARTS)) {
        throw new InvalidUploadPartsException();
      }
      throw err;
    }
  }

  async headObject(key: string): Promise<ObjectInfo> {
    const result = await this.s3.send(
      new HeadObjectCommand({ Bucket: this.config.bucket, Key: key }),
    );
    return { size: result.ContentLength ?? 0, contentType: result.ContentType };
  }

  async getObjectStream(
    key: string,
    range?: { start: number; end: number },
  ): Promise<ObjectStream> {
    const result = await this.s3.send(
      new GetObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Range: range ? `bytes=${range.start}-${range.end}` : undefined,
      }),
    );
    if (!(result.Body instanceof Readable)) {
      throw new Error(`Storage returned a non-stream body for ${key}`);
    }
    return {
      stream: result.Body,
      contentLength: result.ContentLength ?? 0,
      contentType: result.ContentType,
    };
  }

  async putObject(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  /**
   * URL signed against the internal endpoint — reachable only inside the
   * Docker network. Lets ffprobe/ffmpeg read the object over HTTP ranges
   * without copying it to local disk.
   */
  async presignInternalGetUrl(key: string, expiresIn: number): Promise<string> {
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({ Bucket: this.config.bucket, Key: key }),
      { expiresIn },
    );
  }
}
