import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool, PoolClient } from 'pg';

/** <repo>/db/migrations — same relative path from src/db (dev, tests) and dist/db (build). */
export const MIGRATIONS_DIR = join(__dirname, '..', '..', 'db', 'migrations');

// Any fixed 64-bit number works; every instance must use the SAME one.
const MIGRATION_LOCK_ID = 727_001;

export interface MigrationResult {
  applied: string[];
  upToDate: number;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * ┌──────────────────────────── A MIGRATION RUNNER IN ~60 LINES ────────────────────────────┐
 * │ 1. Read db/migrations/*.sql, sorted by name (0001_, 0002_, ...).                         │
 * │ 2. Remember what ran in `schema_migrations(name, checksum)`.                             │
 * │ 3. Run each NEW file in its own transaction — a broken file leaves no half-applied mess. │
 * │ 4. Refuse to boot if an APPLIED file was edited: prod already ran the old version.       │
 * └──────────────────────────────────────────────────────────────────────────────────────────┘
 * Runs at API startup (DbModule) and standalone via `pnpm db:migrate`.
 */
export async function runMigrations(
  pool: Pool,
  dir: string = MIGRATIONS_DIR,
): Promise<MigrationResult> {
  // Advisory locks belong to a SESSION, so take one dedicated connection for the whole run.
  const client = await pool.connect();
  try {
    // If 3 instances start at once, only one migrates; the others wait here,
    // then see nothing to do. (A Postgres-wide mutex — no table is locked.)
    await client.query('select pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    return await migrate(client, dir);
  } finally {
    await client.query('select pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => {});
    client.release();
  }
}

async function migrate(client: PoolClient, dir: string): Promise<MigrationResult> {
  await client.query(`create table if not exists schema_migrations (
    name text primary key,
    checksum text not null,
    applied_at timestamptz default now()
  )`);
  const { rows } = await client.query<{ name: string; checksum: string }>(
    'select name, checksum from schema_migrations',
  );
  const done = new Map(rows.map((r) => [r.name, r.checksum]));

  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const result: MigrationResult = { applied: [], upToDate: 0 };

  for (const file of files) {
    const sql = await readFile(join(dir, file), 'utf8');
    const checksum = sha256(sql);
    const previous = done.get(file);

    if (previous !== undefined) {
      if (previous !== checksum) {
        throw new Error(
          `Migration ${file} was edited after it was applied. Add a new migration instead.`,
        );
      }
      result.upToDate++;
      continue;
    }

    // One transaction per file: the DDL AND its bookkeeping row commit together.
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query('insert into schema_migrations (name, checksum) values ($1, $2)', [
        file,
        checksum,
      ]);
      await client.query('commit');
      result.applied.push(file);
    } catch (err) {
      await client.query('rollback');
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`, { cause: err });
    }
  }
  return result;
}
