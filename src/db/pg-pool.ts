import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Pool } from 'pg';

/**
 * A raw `pg` connection pool. Prisma is our query client, but a few jobs need
 * plain SQL on a plain connection — the migration runner above all (advisory
 * locks + one transaction per file). Using the bare driver there keeps the
 * runner free of any ORM magic.
 *
 * Pool, not Client: a pool hands out connections and reuses them, so many
 * concurrent requests don't each pay the TCP + auth handshake.
 */
export class PgPool extends Pool implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Db');

  constructor(connectionString: string) {
    super({ connectionString, max: 5 });
  }

  /** LIFECYCLE: fail FAST at boot if Postgres is unreachable — not on the first request. */
  async onModuleInit(): Promise<void> {
    await this.query('select 1');
    this.logger.log('db: connected');
  }

  /** LIFECYCLE: runs on SIGTERM thanks to app.enableShutdownHooks() (see main.ts). */
  async onModuleDestroy(): Promise<void> {
    await this.end();
  }
}
