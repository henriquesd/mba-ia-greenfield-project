import { Module } from '@nestjs/common';
import { rootImports } from './config/root-imports';
import { VideoProcessingModule } from './video-processing/video-processing.module';

/** Root module of the video worker process (no HTTP server). */
@Module({
  imports: [...rootImports, VideoProcessingModule],
})
export class WorkerModule {}
