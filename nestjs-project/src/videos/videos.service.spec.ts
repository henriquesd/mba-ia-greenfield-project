import { Readable } from 'stream';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  InvalidVideoStateException,
  RangeNotSatisfiableException,
  VideoAccessDeniedException,
  VideoNotFoundException,
  VideoNotReadyException,
} from '../common/exceptions/domain.exception';
import videosConfig from '../config/videos.config';
import { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from './entities/video.entity';
import { VideoProcessingQueue } from './video-processing.queue';
import { VideosService } from './videos.service';

const MiB = 1024 * 1024;
const PART_SIZE = 100 * MiB;
const USER_ID = 'user-1';
const CHANNEL = { id: 'channel-1' };

function buildVideo(overrides: Partial<Video> = {}): Video {
  return Object.assign(new Video(), {
    id: 'video-1',
    slug: 'abcdefghijk',
    title: 'Clip',
    status: VideoStatus.DRAFT,
    channel_id: CHANNEL.id,
    original_file_name: 'clip.mp4',
    content_type: 'video/mp4',
    size_bytes: 1000,
    storage_key: 'videos/video-1/original',
    upload_id: 'upload-1',
    thumbnail_key: null,
    duration_seconds: null,
    metadata: null,
    failure_reason: null,
    ...overrides,
  });
}

function slugCollision(): QueryFailedError {
  const err = new QueryFailedError('INSERT', [], new Error('duplicate'));
  Object.assign(err, {
    code: '23505',
    detail: 'Key (slug)=(abc) already exists.',
  });
  return err;
}

describe('VideosService', () => {
  let service: VideosService;
  let videoRepository: {
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
    update: jest.Mock;
  };
  let storage: jest.Mocked<
    Pick<
      StorageService,
      | 'createMultipartUpload'
      | 'presignUploadParts'
      | 'completeMultipartUpload'
      | 'headObject'
      | 'getObjectStream'
    >
  >;
  let queue: { enqueue: jest.Mock };

  beforeEach(async () => {
    videoRepository = {
      create: jest.fn((data: Partial<Video>) => buildVideo(data)),
      save: jest.fn((video: Video) => Promise.resolve(video)),
      findOne: jest.fn(),
      update: jest.fn(),
    };
    storage = {
      createMultipartUpload: jest.fn().mockResolvedValue('upload-1'),
      presignUploadParts: jest.fn(
        (...[, , count]: [string, string, number, number]) =>
          Promise.resolve(
            Array.from({ length: count }, (_, i) => ({
              partNumber: i + 1,
              url: `http://storage/part-${i + 1}`,
            })),
          ),
      ),
      completeMultipartUpload: jest.fn().mockResolvedValue(undefined),
      headObject: jest
        .fn()
        .mockResolvedValue({ size: 2048, contentType: 'video/mp4' }),
      getObjectStream: jest.fn().mockResolvedValue({
        stream: Readable.from([Buffer.from('bytes')]),
        contentLength: 100,
        contentType: 'video/mp4',
      }),
    };
    queue = { enqueue: jest.fn().mockResolvedValue(undefined) };

    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: videoRepository },
        {
          provide: ChannelsService,
          useValue: { findByUserId: jest.fn().mockResolvedValue(CHANNEL) },
        },
        { provide: StorageService, useValue: storage },
        { provide: VideoProcessingQueue, useValue: queue },
        {
          provide: videosConfig.KEY,
          useValue: {
            uploadPartSizeBytes: PART_SIZE,
            uploadUrlExpirationSeconds: 3600,
            processingAttempts: 3,
          },
        },
      ],
    }).compile();

    service = module.get(VideosService);
  });

  describe('initiateUpload', () => {
    const dto = {
      title: 'Clip',
      file_name: 'clip.mp4',
      content_type: 'video/mp4',
      file_size: 10 * 1024 * MiB,
    };

    it('should create a draft in the caller channel with an upload id', async () => {
      const session = await service.initiateUpload(USER_ID, dto);

      expect(session.video.status).toBe(VideoStatus.DRAFT);
      expect(session.video.channel_id).toBe(CHANNEL.id);
      expect(session.video.upload_id).toBe('upload-1');
      expect(session.video.storage_key).toBe(
        `videos/${session.video.id}/original`,
      );
    });

    it('should split a 10GB file into ceil(size / partSize) parts', async () => {
      const session = await service.initiateUpload(USER_ID, dto);

      expect(session.partSize).toBe(PART_SIZE);
      expect(session.parts).toHaveLength(103);
    });

    it('should use a single part for a file smaller than the part size', async () => {
      const session = await service.initiateUpload(USER_ID, {
        ...dto,
        file_size: 5 * MiB,
      });

      expect(session.parts).toHaveLength(1);
    });

    it('should retry with a new slug on a slug collision', async () => {
      videoRepository.save
        .mockRejectedValueOnce(slugCollision())
        .mockImplementation((video: Video) => Promise.resolve(video));

      const session = await service.initiateUpload(USER_ID, dto);

      expect(session.video.status).toBe(VideoStatus.DRAFT);
      const createCalls = videoRepository.create.mock.calls as [
        Partial<Video>,
      ][];
      const slugs = createCalls.map(([data]) => data.slug);
      expect(new Set(slugs).size).toBe(2);
    });

    it('should give up after repeated slug collisions', async () => {
      videoRepository.save.mockRejectedValue(slugCollision());

      await expect(service.initiateUpload(USER_ID, dto)).rejects.toThrow(
        QueryFailedError,
      );
      expect(videoRepository.save).toHaveBeenCalledTimes(5);
    });
  });

  describe('completeUpload', () => {
    const dto = { parts: [{ part_number: 1, etag: '"etag-1"' }] };

    it('should complete the upload, move to processing and enqueue the job', async () => {
      videoRepository.findOne.mockResolvedValue(buildVideo());

      const video = await service.completeUpload(USER_ID, 'video-1', dto);

      expect(storage.completeMultipartUpload).toHaveBeenCalledWith(
        'videos/video-1/original',
        'upload-1',
        [{ partNumber: 1, etag: '"etag-1"' }],
      );
      expect(video.status).toBe(VideoStatus.PROCESSING);
      expect(video.size_bytes).toBe(2048);
      expect(video.upload_id).toBeNull();
      expect(queue.enqueue).toHaveBeenCalledWith('video-1');
    });

    it('should reject a video from another channel', async () => {
      videoRepository.findOne.mockResolvedValue(
        buildVideo({ channel_id: 'other-channel' }),
      );

      await expect(
        service.completeUpload(USER_ID, 'video-1', dto),
      ).rejects.toThrow(VideoAccessDeniedException);
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
    });

    it('should reject a video that is no longer a draft', async () => {
      videoRepository.findOne.mockResolvedValue(
        buildVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      );

      await expect(
        service.completeUpload(USER_ID, 'video-1', dto),
      ).rejects.toThrow(InvalidVideoStateException);
    });

    it('should raise VideoNotFoundException for an unknown id', async () => {
      videoRepository.findOne.mockResolvedValue(null);

      await expect(
        service.completeUpload(USER_ID, 'missing', dto),
      ).rejects.toThrow(VideoNotFoundException);
    });

    it('should mark the video failed when the job cannot be enqueued', async () => {
      videoRepository.findOne.mockResolvedValue(buildVideo());
      queue.enqueue.mockRejectedValue(new Error('redis down'));

      await expect(
        service.completeUpload(USER_ID, 'video-1', dto),
      ).rejects.toThrow('redis down');
      expect(videoRepository.update).toHaveBeenCalledWith('video-1', {
        status: VideoStatus.FAILED,
        failure_reason: expect.any(String),
      });
    });
  });

  describe('media access', () => {
    it('should raise VideoNotFoundException for an unknown slug', async () => {
      videoRepository.findOne.mockResolvedValue(null);

      await expect(service.findBySlug('nope')).rejects.toThrow(
        VideoNotFoundException,
      );
    });

    it.each([VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.FAILED])(
      'should refuse to stream a %s video',
      async (status) => {
        videoRepository.findOne.mockResolvedValue(buildVideo({ status }));

        await expect(service.openStream('slug', undefined)).rejects.toThrow(
          VideoNotReadyException,
        );
      },
    );

    it('should stream the requested range of a ready video', async () => {
      videoRepository.findOne.mockResolvedValue(
        buildVideo({ status: VideoStatus.READY, size_bytes: 1000 }),
      );

      const media = await service.openStream('slug', 'bytes=0-99');

      expect(storage.getObjectStream).toHaveBeenCalledWith(
        'videos/video-1/original',
        { start: 0, end: 99 },
      );
      expect(media.range).toEqual({ start: 0, end: 99, size: 1000 });
    });

    it('should stream the whole object without a Range header', async () => {
      videoRepository.findOne.mockResolvedValue(
        buildVideo({ status: VideoStatus.READY }),
      );

      const media = await service.openStream('slug', undefined);

      expect(storage.getObjectStream).toHaveBeenCalledWith(
        'videos/video-1/original',
      );
      expect(media.range).toBeUndefined();
    });

    it('should reject an unsatisfiable range', async () => {
      videoRepository.findOne.mockResolvedValue(
        buildVideo({ status: VideoStatus.READY, size_bytes: 1000 }),
      );

      await expect(service.openStream('slug', 'bytes=5000-')).rejects.toThrow(
        RangeNotSatisfiableException,
      );
    });

    it('should refuse the thumbnail of a video without one', async () => {
      videoRepository.findOne.mockResolvedValue(
        buildVideo({ status: VideoStatus.READY, thumbnail_key: null }),
      );

      await expect(service.openThumbnail('slug')).rejects.toThrow(
        VideoNotReadyException,
      );
    });
  });
});
