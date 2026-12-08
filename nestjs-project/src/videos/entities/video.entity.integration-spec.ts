import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { generateVideoSlug } from '../slug.util';
import { Video, VideoStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'video_owner@example.com', password: 'hashed' });
    channel = await dataSource.getRepository(Channel).save({
      name: 'owner',
      nickname: 'video_owner',
      user_id: user.id,
    });
  });

  function buildVideo(overrides: Partial<Video> = {}): Partial<Video> {
    return {
      slug: generateVideoSlug(),
      title: 'My first video',
      channel_id: channel.id,
      original_file_name: 'clip.mp4',
      content_type: 'video/mp4',
      size_bytes: 10 * 1024 * 1024 * 1024,
      storage_key: 'videos/x/original',
      ...overrides,
    };
  }

  it('should persist a video with status draft by default', async () => {
    const saved = await videoRepository.save(buildVideo());

    const found = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(found.status).toBe(VideoStatus.DRAFT);
    expect(found.thumbnail_key).toBeNull();
    expect(found.duration_seconds).toBeNull();
    expect(found.created_at).toBeInstanceOf(Date);
  });

  it('should round-trip a 10GB size_bytes as a number', async () => {
    const saved = await videoRepository.save(buildVideo());

    const found = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(found.size_bytes).toBe(10737418240);
  });

  it('should round-trip metadata as jsonb', async () => {
    const metadata = {
      width: 1920,
      height: 1080,
      video_codec: 'h264',
      audio_codec: 'aac',
      format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
      bit_rate: 4500000,
      frame_rate: 29.97,
    };
    const saved = await videoRepository.save(buildVideo({ metadata }));

    const found = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(found.metadata).toEqual(metadata);
  });

  it('should reject a duplicate slug', async () => {
    const slug = generateVideoSlug();
    await videoRepository.save(buildVideo({ slug }));

    await expect(videoRepository.save(buildVideo({ slug }))).rejects.toThrow(
      QueryFailedError,
    );
  });

  it('should reject a video pointing to a missing channel', async () => {
    await expect(
      videoRepository.save(
        buildVideo({ channel_id: '00000000-0000-0000-0000-000000000000' }),
      ),
    ).rejects.toThrow(QueryFailedError);
  });

  it('should be reachable from its channel (one-to-many)', async () => {
    await videoRepository.save(buildVideo());
    await videoRepository.save(buildVideo());

    const withVideos = await dataSource.getRepository(Channel).findOneOrFail({
      where: { id: channel.id },
      relations: ['videos'],
    });
    expect(withVideos.videos).toHaveLength(2);
  });
});
