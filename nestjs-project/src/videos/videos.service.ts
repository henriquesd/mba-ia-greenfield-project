import { randomUUID } from 'crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Readable } from 'stream';
import { Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors';
import {
  InvalidVideoStateException,
  VideoAccessDeniedException,
  VideoNotFoundException,
  VideoNotReadyException,
} from '../common/exceptions/domain.exception';
import videosConfig from '../config/videos.config';
import { StorageService, type PresignedPart } from '../storage/storage.service';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import {
  Video,
  VideoStatus,
  type VideoMetadata,
} from './entities/video.entity';
import { resolveByteRange } from './range.util';
import { generateVideoSlug } from './slug.util';
import { VideoProcessingQueue } from './video-processing.queue';
import { VIDEO_SLUG, VIDEO_STREAM, videoStorageKeys } from './videos.constants';

/** S3 accepts at most 10,000 parts per multipart upload. */
const MAX_UPLOAD_PARTS = 10000;

export interface UploadSession {
  video: Video;
  uploadId: string;
  partSize: number;
  expiresIn: number;
  parts: PresignedPart[];
}

export interface VideoMedia {
  video: Video;
  stream: Readable;
  contentLength: number;
  contentType: string;
  /** Present when the response is a `206 Partial Content`. */
  range?: { start: number; end: number; size: number };
}

export interface ProcessingResult {
  durationSeconds: number;
  metadata: VideoMetadata;
  thumbnailKey: string;
}

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    private readonly videoProcessingQueue: VideoProcessingQueue,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
  ) {}

  /**
   * Pre-registers the video as a draft and opens a multipart upload. The
   * client sends the bytes straight to storage through the returned URLs.
   */
  async initiateUpload(
    userId: string,
    dto: CreateVideoDto,
  ): Promise<UploadSession> {
    const channel = await this.channelsService.findByUserId(userId);
    const video = await this.insertDraft(channel.id, dto);

    const uploadId = await this.storageService.createMultipartUpload(
      video.storage_key,
      video.content_type,
    );
    video.upload_id = uploadId;
    await this.videoRepository.save(video);

    const partSize = this.resolvePartSize(dto.file_size);
    const expiresIn = this.config.uploadUrlExpirationSeconds;
    const parts = await this.storageService.presignUploadParts(
      video.storage_key,
      uploadId,
      Math.ceil(dto.file_size / partSize),
      expiresIn,
    );

    return { video, uploadId, partSize, expiresIn, parts };
  }

  /** Finalizes the multipart upload and hands the video to the worker. */
  async completeUpload(
    userId: string,
    videoId: string,
    dto: CompleteUploadDto,
  ): Promise<Video> {
    const video = await this.findOwnedVideo(userId, videoId);
    if (video.status !== VideoStatus.DRAFT || !video.upload_id) {
      throw new InvalidVideoStateException();
    }

    await this.storageService.completeMultipartUpload(
      video.storage_key,
      video.upload_id,
      dto.parts.map((part) => ({
        partNumber: part.part_number,
        etag: part.etag,
      })),
    );
    const { size } = await this.storageService.headObject(video.storage_key);

    video.size_bytes = size;
    video.upload_id = null;
    video.status = VideoStatus.PROCESSING;
    await this.videoRepository.save(video);

    try {
      await this.videoProcessingQueue.enqueue(video.id);
    } catch (err) {
      // Without a job nothing would ever leave `processing` — surface it.
      await this.markFailed(video.id, 'Could not enqueue the processing job');
      throw err;
    }
    return video;
  }

  async findBySlug(slug: string): Promise<Video> {
    const video = await this.videoRepository.findOne({ where: { slug } });
    if (!video) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  async findById(id: string): Promise<Video> {
    const video = await this.videoRepository.findOne({ where: { id } });
    if (!video) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  async openStream(
    slug: string,
    rangeHeader: string | undefined,
  ): Promise<VideoMedia> {
    const video = await this.findReadyBySlug(slug);
    if (!rangeHeader) {
      return this.openFullObject(video);
    }

    const range = resolveByteRange(
      rangeHeader,
      video.size_bytes,
      VIDEO_STREAM.MAX_CHUNK_BYTES,
    );
    const object = await this.storageService.getObjectStream(
      video.storage_key,
      range,
    );
    return {
      video,
      stream: object.stream,
      contentLength: object.contentLength,
      contentType: video.content_type,
      range: { ...range, size: video.size_bytes },
    };
  }

  async openDownload(slug: string): Promise<VideoMedia> {
    const video = await this.findReadyBySlug(slug);
    return this.openFullObject(video);
  }

  async openThumbnail(slug: string): Promise<VideoMedia> {
    const video = await this.findReadyBySlug(slug);
    if (!video.thumbnail_key) {
      throw new VideoNotReadyException();
    }
    const object = await this.storageService.getObjectStream(
      video.thumbnail_key,
    );
    return {
      video,
      stream: object.stream,
      contentLength: object.contentLength,
      contentType: object.contentType ?? 'image/jpeg',
    };
  }

  async markReady(id: string, result: ProcessingResult): Promise<void> {
    await this.videoRepository.update(id, {
      status: VideoStatus.READY,
      duration_seconds: result.durationSeconds,
      metadata: result.metadata,
      thumbnail_key: result.thumbnailKey,
      failure_reason: null,
    });
  }

  async markFailed(id: string, reason: string): Promise<void> {
    await this.videoRepository.update(id, {
      status: VideoStatus.FAILED,
      failure_reason: reason,
    });
  }

  private async insertDraft(
    channelId: string,
    dto: CreateVideoDto,
  ): Promise<Video> {
    const id = randomUUID();

    for (let attempt = 1; ; attempt++) {
      try {
        return await this.videoRepository.save(
          this.videoRepository.create({
            id,
            slug: generateVideoSlug(),
            title: dto.title,
            status: VideoStatus.DRAFT,
            channel_id: channelId,
            original_file_name: dto.file_name,
            content_type: dto.content_type,
            size_bytes: dto.file_size,
            storage_key: videoStorageKeys.original(id),
          }),
        );
      } catch (err) {
        // 64-bit slugs practically never collide; retry just in case.
        if (
          !isPgUniqueViolationOnColumn(err, 'slug') ||
          attempt >= VIDEO_SLUG.MAX_ATTEMPTS
        ) {
          throw err;
        }
      }
    }
  }

  private resolvePartSize(fileSize: number): number {
    return Math.max(
      this.config.uploadPartSizeBytes,
      Math.ceil(fileSize / MAX_UPLOAD_PARTS),
    );
  }

  private async findOwnedVideo(
    userId: string,
    videoId: string,
  ): Promise<Video> {
    const video = await this.findById(videoId);
    const channel = await this.channelsService.findByUserId(userId);
    if (video.channel_id !== channel.id) {
      throw new VideoAccessDeniedException();
    }
    return video;
  }

  private async findReadyBySlug(slug: string): Promise<Video> {
    const video = await this.findBySlug(slug);
    if (video.status !== VideoStatus.READY) {
      throw new VideoNotReadyException();
    }
    return video;
  }

  private async openFullObject(video: Video): Promise<VideoMedia> {
    const object = await this.storageService.getObjectStream(video.storage_key);
    return {
      video,
      stream: object.stream,
      contentLength: object.contentLength,
      contentType: video.content_type,
    };
  }
}
