import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { runMigrations } from '../src/db/migrator';
import { createPrisma } from '../src/db/prisma.service';
import { seedUsers } from '../src/db/seed';
import { TEST_DATABASE_URL, TEST_REDIS_URL } from './test-urls';

/**
 * Runs ONCE before the whole test run (vitest.config.ts → globalSetup):
 * a clean `fde_test` schema, migrated and seeded, and an empty Redis DB 15.
 * Each test file then boots the real app on top of it.
 */
export async function setup(): Promise<void> {
  const pool = new Pool({ connectionString: TEST_DATABASE_URL });
  try {
    await pool.query('drop schema public cascade; create schema public');
    await runMigrations(pool);
  } finally {
    await pool.end();
  }
  const prisma = createPrisma(TEST_DATABASE_URL);
  await seedUsers(prisma);
  await prisma.$disconnect();

  const redis = new Redis(TEST_REDIS_URL);
  await redis.flushdb();
  redis.disconnect();
}
