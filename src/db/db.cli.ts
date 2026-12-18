/**
 * Database CLI — `pnpm db:migrate | db:seed | db:reset`.
 * Runs the SAME migrator the API runs at boot, so there is one code path.
 */
import { Pool } from 'pg';
import { runMigrations } from './migrator';
import { createPrisma } from './prisma.service';
import { seedUsers } from './seed';

async function main(command: string | undefined): Promise<void> {
  try {
    process.loadEnvFile('.env');
  } catch {
    // fine: variables may come from the real environment
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (see .env.example)');
  const pool = new Pool({ connectionString: url });

  try {
    if (command === 'reset') {
      // A footgun with a safety catch: never wipe a production database.
      if (process.env.NODE_ENV === 'production') {
        throw new Error('db:reset refuses to run with NODE_ENV=production');
      }
      await pool.query('drop schema public cascade; create schema public');
      console.log('reset: dropped and recreated schema "public"');
    }
    if (command === 'migrate' || command === 'reset') {
      const { applied, upToDate } = await runMigrations(pool);
      console.log(`migrations: applied ${applied.length}, up to date ${upToDate}`);
    }
    if (command === 'seed' || command === 'reset') {
      const prisma = createPrisma(url);
      await seedUsers(prisma);
      await prisma.$disconnect();
      console.log('seed: 3 users upserted');
    }
    if (!['migrate', 'seed', 'reset'].includes(command ?? '')) {
      throw new Error('usage: db.cli.ts migrate|seed|reset');
    }
  } finally {
    await pool.end();
  }
}

main(process.argv[2]).catch((err: Error) => {
  console.error(`❌ ${err.message}`);
  process.exit(1);
});
