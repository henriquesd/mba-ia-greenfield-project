import { EntitiesMetadataStorage } from '@nestjs/typeorm/dist/entities-metadata.storage';
import { DEFAULT_DATA_SOURCE_NAME } from '@nestjs/typeorm/dist/typeorm.constants';
import { DataSource } from 'typeorm';
import './worker.module';

describe('WorkerModule', () => {
  /**
   * The worker relies on `autoLoadEntities`, so only entities registered via
   * `forFeature` in its own import graph are known to TypeORM. A relation to an
   * unregistered entity makes the worker crash on boot with
   * "Entity metadata for X#y was not found".
   */
  it('should register every entity reachable through relations', async () => {
    const entities = EntitiesMetadataStorage.getEntitiesByDataSource(
      DEFAULT_DATA_SOURCE_NAME,
    );
    const dataSource = new DataSource({ type: 'postgres', entities });

    await expect(dataSource['buildMetadatas']()).resolves.toBeUndefined();
  });
});
