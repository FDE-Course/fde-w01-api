import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { runMigrations } from './migrator';
import { PgPool } from './pg-pool';

/**
 * LIFECYCLE: Nest awaits every onModuleInit BEFORE app.listen() accepts a
 * request — so no request can ever see an un-migrated schema.
 *
 * Note we do NOT run `prisma migrate` at runtime: the schema is owned by plain
 * SQL files that anyone can read; Prisma is only our typed query client.
 */
@Injectable()
export class MigrationsRunner implements OnModuleInit {
  private readonly logger = new Logger('Db');

  constructor(private readonly pool: PgPool) {}

  async onModuleInit(): Promise<void> {
    const { applied, upToDate } = await runMigrations(this.pool);
    this.logger.log(`migrations: applied ${applied.length}, up to date ${upToDate}`);
  }
}
