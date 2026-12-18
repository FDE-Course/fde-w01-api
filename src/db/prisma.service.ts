import { type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

/**
 * Prisma = our TYPED query client: `prisma.users.findUnique(...)` is checked
 * against the real table columns at compile time (types come from
 * `pnpm db:pull`, which introspects the schema our SQL migrations built).
 *
 * Prisma 7+ talks to Postgres through a "driver adapter" — here the same `pg`
 * driver the migrator uses — instead of a bundled Rust engine.
 */
export function createPrisma(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/**
 * Injectable Prisma client. Prisma connects lazily on the first query, so no
 * onModuleInit is needed; we only disconnect on shutdown.
 */
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(connectionString: string) {
    super({ adapter: new PrismaPg({ connectionString }) });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
