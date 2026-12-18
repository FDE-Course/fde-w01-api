// Prisma CLI config (Prisma 7+). The CLI is a DEV tool here: we only use it for
// `prisma db pull` (introspect the schema our SQL migrations created) and
// `prisma generate` (emit the typed client). Migrations are NOT Prisma's job.
import { defineConfig } from 'prisma/config';

// Prisma 7 no longer reads .env by itself; Node ≥ 21 can.
try {
  process.loadEnvFile('.env');
} catch {
  // no .env (CI, fresh clone) — `prisma generate` doesn't need a database anyway
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
