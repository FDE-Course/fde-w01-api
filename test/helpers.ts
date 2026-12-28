import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import { join } from 'node:path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { createPrisma } from '../src/db/prisma.service';
import { PromptRegistry } from '../src/prompts/prompt-registry';
import { TEST_DATABASE_URL, TEST_REDIS_URL } from './test-urls';

type Override = { token: unknown; value: unknown };

/**
 * Boots the REAL AppModule (same pipes/parsers as main.ts) on an in-memory
 * HTTP server. `init()` runs lifecycle hooks: DB + Redis connect, migrations run.
 * (Users are seeded once per test run by test/global-setup.ts.)
 * Pass overrides to swap providers — e.g. a spy-able LLM provider.
 */
export async function createTestApp(overrides?: Override | Override[]) {
  await resetRedis(); // fresh rate-limit buckets, cache and idempotency keys per test file
  let builder = Test.createTestingModule({ imports: [AppModule] });
  for (const o of [overrides ?? []].flat()) {
    builder = builder.overrideProvider(o.token).useValue(o.value);
  }
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  return app;
}

/** Serves test/fixtures/prompts (triage v1 + v2), so tests don't depend on the real wording. */
class FixtureRegistry extends PromptRegistry {
  override onModuleInit(): void {
    this.load(join(__dirname, 'fixtures', 'prompts'));
  }
}
export const fixturePrompts = () => ({ token: PromptRegistry, value: new FixtureRegistry() });

/** Password grant, form-encoded — exactly like a real OAuth2 client. */
export async function login(app: INestApplication, username: string, password: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/token')
    .type('form')
    .send({ grant_type: 'password', username, password });
  return res.body as { access_token: string; refresh_token: string; scope: string };
}

/** A Prisma client on the test database, for asserting on rows (e.g. llm_calls). */
export function testPrisma() {
  return createPrisma(TEST_DATABASE_URL);
}

/** Empties the test Redis DB (15). */
export async function resetRedis() {
  const redis = new Redis(TEST_REDIS_URL);
  await redis.flushdb();
  redis.disconnect();
}

export const chatBody = (content = 'Hello', extra: Record<string, unknown> = {}) => ({
  messages: [{ role: 'user', content }],
  ...extra,
});
