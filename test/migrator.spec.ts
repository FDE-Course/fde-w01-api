import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/db/migrator';
import { TEST_DATABASE_URL } from './test-urls';

/**
 * The migrator against real Postgres. Each test gets its OWN schema (via the
 * connection's search_path) and its own temp migrations folder, so it can't
 * disturb the app's tables in `public`.
 */
const pools: Pool[] = [];
let counter = 0;

async function sandbox() {
  const schema = `mig_${process.pid}_${counter++}`;
  const admin = new Pool({ connectionString: TEST_DATABASE_URL });
  await admin.query(`drop schema if exists ${schema} cascade; create schema ${schema}`);
  await admin.end();
  const open = () => {
    const pool = new Pool({
      connectionString: TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
    });
    pools.push(pool);
    return pool;
  };
  const dir = await mkdtemp(join(tmpdir(), 'migrations-'));
  // pg_sleep makes the migration slow enough that concurrent runs truly overlap.
  await writeFile(join(dir, '0001_a.sql'), 'select pg_sleep(0.2); create table a (id int);');
  await writeFile(join(dir, '0002_b.sql'), 'create table b (id int);');
  return { open, dir };
}

describe('migrator', () => {
  afterEach(async () => {
    await Promise.all(pools.splice(0).map((p) => p.end()));
  });

  it('applies every file once; a second run applies nothing', async () => {
    const { open, dir } = await sandbox();
    const pool = open();
    expect(await runMigrations(pool, dir)).toEqual({
      applied: ['0001_a.sql', '0002_b.sql'],
      upToDate: 0,
    });
    expect(await runMigrations(pool, dir)).toEqual({ applied: [], upToDate: 2 });
  });

  it('refuses to run when an applied file was edited', async () => {
    const { open, dir } = await sandbox();
    const pool = open();
    await runMigrations(pool, dir);
    await writeFile(join(dir, '0002_b.sql'), 'create table b (id bigint);'); // 😱 edited in place
    await expect(runMigrations(pool, dir)).rejects.toThrow(
      'Migration 0002_b.sql was edited after it was applied. Add a new migration instead.',
    );
  });

  it('two concurrent runs → exactly one applies (advisory lock)', async () => {
    const { open, dir } = await sandbox();
    // Two pools = two "API instances" booting at the same moment.
    const [r1, r2] = await Promise.all([runMigrations(open(), dir), runMigrations(open(), dir)]);
    const applied = [...r1.applied, ...r2.applied].sort();
    expect(applied).toEqual(['0001_a.sql', '0002_b.sql']); // each file applied exactly once
    expect([r1.upToDate, r2.upToDate].sort()).toEqual([0, 2]); // the waiter saw nothing to do
  });

  it('a failing file is rolled back and not recorded', async () => {
    const { open, dir } = await sandbox();
    const pool = open();
    await writeFile(join(dir, '0003_bad.sql'), 'create table c (id int); select * from nope;');
    await expect(runMigrations(pool, dir)).rejects.toThrow(/0003_bad.sql failed/);
    const { rows } = await pool.query("select to_regclass('c') as c");
    expect(rows[0].c).toBeNull(); // table c was rolled back with the failing statement
    expect(await runMigrations(pool, dir).catch(() => 'still failing')).toBe('still failing');
  });
});
