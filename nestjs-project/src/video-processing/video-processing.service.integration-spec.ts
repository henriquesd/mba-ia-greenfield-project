import { randomUUID } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import {
  generateSampleVideo,
  isJpeg,
  SAMPLE_VIDEO,
} from '../test/sample-video';
import { readStream } from '../test/storage';
import { createChannelOwner, videoInfrastructureImports } from '../test/videos';
import { generateVideoSlug } from '../videos/slug.util';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { videoStorageKeys } from '../videos/videos.constants';
import { InvalidMediaError } from './invalid-media.error';
import { VideoProcessingModule } from './video-processing.module';
import { VideoProcessingService } from './video-processing.service';

describe('VideoProcessingService (integration — DB, MinIO, ffmpeg)', () => {
  let module: TestingModule;
  let service: VideoProcessingService;
  let storage: StorageService;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;
  let sampleVideo: Buffer;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [...videoInfrastructureImports(), VideoProcessingModule],
    }).compile();
    await module.init();

    service = module.get(VideoProcessingService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
    sampleVideo = await generateSampleVideo();
  }, 60000);

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    ({ channel } = await createChannelOwner(dataSource));
  });

  async function createUploadedVideo(
    content: Buffer,
    status = VideoStatus.PROCESSING,
  ): Promise<Video> {
    const id = randomUUID();
    const storageKey = videoStorageKeys.original(id);
    await storage.putObject(storageKey, content, 'video/mp4');
    return videoRepository.save({
      id,
      slug: generateVideoSlug(),
      title: 'Processing clip',
      status,
      channel_id: channel.id,
      original_file_name: 'clip.mp4',
      content_type: 'video/mp4',
      size_bytes: content.length,
      storage_key: storageKey,
    });
  }

  it('should store duration, metadata and thumbnail and mark the video ready', async () => {
    const video = await createUploadedVideo(sampleVideo);

    await service.process(video.id);

    const processed = await videoRepository.findOneByOrFail({ id: video.id });
    expect(processed.status).toBe(VideoStatus.READY);
    expect(processed.duration_seconds).toBeCloseTo(
      SAMPLE_VIDEO.DURATION_SECONDS,
      0,
    );
    expect(processed.metadata).toMatchObject({
      width: SAMPLE_VIDEO.WIDTH,
      height: SAMPLE_VIDEO.HEIGHT,
      video_codec: 'h264',
    });
    expect(processed.thumbnail_key).toBe(videoStorageKeys.thumbnail(video.id));

    const { stream, contentType } = await storage.getObjectStream(
      processed.thumbnail_key!,
    );
    expect(contentType).toBe('image/jpeg');
    expect(isJpeg(await readStream(stream))).toBe(true);
  }, 60000);

  it('should raise InvalidMediaError for a file that is not a video', async () => {
    const video = await createUploadedVideo(Buffer.from('not a video at all'));

    await expect(service.process(video.id)).rejects.toThrow(InvalidMediaError);
  }, 60000);

  it('should leave videos that are not processing untouched', async () => {
    const video = await createUploadedVideo(sampleVideo, VideoStatus.READY);

    await service.process(video.id);

    const untouched = await videoRepository.findOneByOrFail({ id: video.id });
    expect(untouched.thumbnail_key).toBeNull();
  });
});
