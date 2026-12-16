import { Module } from '@nestjs/common';
import { rootImports } from './config/root-imports';
import { UsersModule } from './users/users.module';
import { VideoProcessingModule } from './video-processing/video-processing.module';

/**
 * Root module of the video worker process (no HTTP server).
 *
 * `autoLoadEntities` only knows entities registered via `forFeature`.
 * `UsersModule` registers `User`, which `Channel` (loaded through
 * `VideoProcessingModule`) relates to — without it the worker fails on boot
 * with "Entity metadata for Channel#user was not found".
 */
@Module({
  imports: [...rootImports, UsersModule, VideoProcessingModule],
})
export class WorkerModule {}
