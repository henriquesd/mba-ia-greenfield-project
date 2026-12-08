import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { VideosModule } from '../videos/videos.module';
import { FfmpegService } from './ffmpeg.service';
import { VideoProcessingProcessor } from './video-processing.processor';
import { VideoProcessingService } from './video-processing.service';

/**
 * Consumer side of the `video-processing` queue. Imported only by the worker
 * process (WorkerModule) — never by the HTTP API — so FFmpeg work never
 * competes with request handling.
 */
@Module({
  imports: [VideosModule, StorageModule],
  providers: [FfmpegService, VideoProcessingService, VideoProcessingProcessor],
})
export class VideoProcessingModule {}
