import { Test } from '@nestjs/testing';
import { Job, UnrecoverableError } from 'bullmq';
import type { ProcessVideoJobData } from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';
import { InvalidMediaError } from './invalid-media.error';
import {
  isFinalFailure,
  VideoProcessingProcessor,
} from './video-processing.processor';
import { VideoProcessingService } from './video-processing.service';

function buildJob(
  attemptsMade: number,
  attempts = 3,
): Job<ProcessVideoJobData> {
  return {
    data: { videoId: 'video-1' },
    attemptsMade,
    opts: { attempts },
  } as unknown as Job<ProcessVideoJobData>;
}

describe('VideoProcessingProcessor', () => {
  let processor: VideoProcessingProcessor;
  let processing: { process: jest.Mock };
  let videosService: { markFailed: jest.Mock };

  beforeEach(async () => {
    processing = { process: jest.fn().mockResolvedValue(undefined) };
    videosService = { markFailed: jest.fn().mockResolvedValue(undefined) };

    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingProcessor,
        { provide: VideoProcessingService, useValue: processing },
        { provide: VideosService, useValue: videosService },
      ],
    }).compile();

    processor = module.get(VideoProcessingProcessor);
  });

  describe('process', () => {
    it('should process the video referenced by the job', async () => {
      await processor.process(buildJob(0));

      expect(processing.process).toHaveBeenCalledWith('video-1');
    });

    it('should turn InvalidMediaError into an UnrecoverableError', async () => {
      processing.process.mockRejectedValue(
        new InvalidMediaError('File has no video stream'),
      );

      await expect(processor.process(buildJob(0))).rejects.toThrow(
        UnrecoverableError,
      );
    });

    it('should rethrow other errors so BullMQ retries them', async () => {
      const transient = new Error('storage timeout');
      processing.process.mockRejectedValue(transient);

      await expect(processor.process(buildJob(0))).rejects.toBe(transient);
    });
  });

  describe('onFailed', () => {
    it('should not mark the video failed while attempts remain', async () => {
      await processor.onFailed(buildJob(1), new Error('storage timeout'));

      expect(videosService.markFailed).not.toHaveBeenCalled();
    });

    it('should mark the video failed after the last attempt', async () => {
      await processor.onFailed(buildJob(3), new Error('storage timeout'));

      expect(videosService.markFailed).toHaveBeenCalledWith(
        'video-1',
        'storage timeout',
      );
    });

    it('should mark the video failed immediately on unrecoverable errors', async () => {
      await processor.onFailed(
        buildJob(1),
        new UnrecoverableError('File has no video stream'),
      );

      expect(videosService.markFailed).toHaveBeenCalledWith(
        'video-1',
        'File has no video stream',
      );
    });

    it('should not throw when marking the video failed fails', async () => {
      videosService.markFailed.mockRejectedValue(new Error('db down'));

      await expect(
        processor.onFailed(buildJob(3), new Error('boom')),
      ).resolves.toBeUndefined();
    });
  });
});

describe('isFinalFailure', () => {
  it('should treat a job without explicit attempts as single-attempt', () => {
    const job = { attemptsMade: 1, opts: {} } as unknown as Job;

    expect(isFinalFailure(job, new Error('x'))).toBe(true);
  });
});
