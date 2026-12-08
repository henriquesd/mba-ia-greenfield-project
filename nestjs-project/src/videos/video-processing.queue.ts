import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Queue } from 'bullmq';
import videosConfig from '../config/videos.config';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING,
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from './videos.constants';

/** Producer side of the `video-processing` queue (consumer lives in the worker). */
@Injectable()
export class VideoProcessingQueue {
  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE) private readonly queue: Queue,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
  ) {}

  async enqueue(videoId: string): Promise<void> {
    const data: ProcessVideoJobData = { videoId };
    await this.queue.add(PROCESS_VIDEO_JOB, data, {
      // One job per video: a repeated completion cannot enqueue twice.
      jobId: videoId,
      attempts: this.config.processingAttempts,
      backoff: {
        type: 'exponential',
        delay: VIDEO_PROCESSING.BACKOFF_DELAY_MS,
      },
      removeOnComplete: true,
      removeOnFail: VIDEO_PROCESSING.KEEP_FAILED_JOBS,
    });
  }
}
