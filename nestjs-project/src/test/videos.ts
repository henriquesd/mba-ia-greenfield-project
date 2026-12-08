import { BullModule } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import redisConfig from '../config/redis.config';
import storageConfig from '../config/storage.config';
import videosConfig from '../config/videos.config';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { createTestDataSource } from './create-test-data-source';

export const VIDEO_TEST_ENTITIES = [
  User,
  Channel,
  RefreshToken,
  VerificationToken,
  Video,
];

/**
 * Isolated BullMQ key prefix: jobs enqueued by integration tests are not
 * visible to the Compose `worker` service (which uses the default prefix).
 */
export const TEST_QUEUE_PREFIX = 'streamtube-test';

/** Infrastructure imports for integration test modules touching videos. */
export function videoInfrastructureImports() {
  return [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      load: [storageConfig, videosConfig, redisConfig],
    }),
    TypeOrmModule.forRoot(createTestDataSource(VIDEO_TEST_ENTITIES).options),
    BullModule.forRoot({
      prefix: TEST_QUEUE_PREFIX,
      connection: {
        host: process.env.REDIS_HOST ?? 'redis',
        port: Number(process.env.REDIS_PORT ?? 6379),
      },
    }),
  ];
}

let ownerCounter = 0;

/** Creates a user + channel pair to own test videos. */
export async function createChannelOwner(
  dataSource: DataSource,
): Promise<{ user: User; channel: Channel }> {
  const n = ++ownerCounter;
  const user = await dataSource
    .getRepository(User)
    .save({ email: `video_owner_${n}@example.com`, password: 'hashed' });
  const channel = await dataSource.getRepository(Channel).save({
    name: `owner_${n}`,
    nickname: `video_owner_${n}`,
    user_id: user.id,
  });
  return { user, channel };
}
