import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import {
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';
import { InvalidMediaError } from './invalid-media.error';
import { VideoProcessingService } from './video-processing.service';

/**
 * `failed` fires after every failed attempt; only the last one (or an
 * unrecoverable error) is terminal. BullMQ increments `attemptsMade` before
 * emitting the event.
 */
export function isFinalFailure(job: Job, error: Error): boolean {
  const isUnrecoverable =
    error instanceof UnrecoverableError || error.name === 'UnrecoverableError';
  return isUnrecoverable || job.attemptsMade >= (job.opts.attempts ?? 1);
}

@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessingProcessor.name);

  constructor(
    private readonly videoProcessingService: VideoProcessingService,
    private readonly videosService: VideosService,
  ) {
    super();
  }

  async process(job: Job<ProcessVideoJobData>): Promise<void> {
    try {
      await this.videoProcessingService.process(job.data.videoId);
    } catch (err) {
      if (err instanceof InvalidMediaError) {
        // Retrying a non-video file is pointless — fail the job right away.
        throw new UnrecoverableError(err.message);
      }
      throw err;
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoJobData> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    this.logger.warn(
      `Video ${job.data.videoId} attempt ${job.attemptsMade} failed: ${error.message}`,
    );
    if (!isFinalFailure(job, error)) return;

    // Background context: log instead of rethrowing (would crash the worker).
    try {
      await this.videosService.markFailed(job.data.videoId, error.message);
    } catch (markErr) {
      this.logger.error(
        `Could not mark video ${job.data.videoId} as failed`,
        markErr instanceof Error ? markErr.stack : String(markErr),
      );
    }
  }
}
