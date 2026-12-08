import { Injectable, Logger } from '@nestjs/common';
import { StorageService } from '../storage/storage.service';
import { VideoStatus } from '../videos/entities/video.entity';
import { VIDEO_PROCESSING, videoStorageKeys } from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';
import { FfmpegService } from './ffmpeg.service';

@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    private readonly videosService: VideosService,
    private readonly storageService: StorageService,
    private readonly ffmpegService: FfmpegService,
  ) {}

  /**
   * Extracts duration/metadata and a thumbnail, then marks the video ready.
   * Idempotent: only videos still in `processing` are touched, and the
   * thumbnail key is deterministic, so a retried job overwrites safely.
   */
  async process(videoId: string): Promise<void> {
    const video = await this.videosService.findById(videoId);
    if (video.status !== VideoStatus.PROCESSING) {
      this.logger.warn(
        `Skipping video ${videoId}: status is ${video.status}, expected processing`,
      );
      return;
    }

    const sourceUrl = await this.storageService.presignInternalGetUrl(
      video.storage_key,
      VIDEO_PROCESSING.INTERNAL_URL_EXPIRATION_SECONDS,
    );
    const probe = await this.ffmpegService.probe(sourceUrl);

    const frameAt = Math.min(
      probe.durationSeconds * VIDEO_PROCESSING.THUMBNAIL_POSITION_RATIO,
      VIDEO_PROCESSING.THUMBNAIL_MAX_POSITION_SECONDS,
    );
    const frame = await this.ffmpegService.extractFrame(sourceUrl, frameAt);
    const thumbnailKey = videoStorageKeys.thumbnail(video.id);
    await this.storageService.putObject(
      thumbnailKey,
      frame,
      VIDEO_PROCESSING.THUMBNAIL_CONTENT_TYPE,
    );

    await this.videosService.markReady(video.id, {
      durationSeconds: probe.durationSeconds,
      metadata: probe.metadata,
      thumbnailKey,
    });
  }
}
