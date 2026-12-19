// Local test infrastructure: a separate database and Redis logical DB 15, so a
// test run never touches dev data. Override via TEST_DATABASE_URL / TEST_REDIS_URL.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://fde:fde@localhost:5432/fde_test';
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15';
