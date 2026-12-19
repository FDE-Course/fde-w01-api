import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LLM_ADAPTER } from '../src/llm/llm-provider.interface';
import { backoffMs } from '../src/llm/retry-policy';
import { FlakyProvider, http400, http429, http503 } from './fakes';
import { chatBody, createTestApp, login, testPrisma } from './helpers';

describe('resilient LLM client (retries)', () => {
  let app: INestApplication;
  let token: string;
  const prisma = testPrisma();
  // Override the RAW adapter: the real ResilientLlmProvider wraps our fake.
  const flaky = new FlakyProvider();
  const lastCall = async () =>
    (await prisma.llm_calls.findMany({ orderBy: { id: 'desc' }, take: 1 }))[0];

  beforeAll(async () => {
    app = await createTestApp({ token: LLM_ADAPTER, value: flaky });
    token = (await login(app, 'alice', 'alice123')).access_token;
  });
  beforeEach(() => {
    flaky.calls = 0;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const chat = () =>
    request(app.getHttpServer()).post('/chat').auth(token, { type: 'bearer' }).send(chatBody());

  it('429 twice, then success → 200 after 3 attempts (recorded in llm_calls)', async () => {
    flaky.failures = [http429(), http429()];
    const res = await chat();
    expect(res.status).toBe(200);
    expect(flaky.calls).toBe(3);
    expect(await lastCall()).toMatchObject({ status: 'ok', attempts: 3 });
  });

  it('400 → no retry (the same request would fail again) → 502', async () => {
    flaky.failures = [http400()];
    const res = await chat();
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: 'upstream_error', provider: 'mock' });
    expect(flaky.calls).toBe(1);
    expect(await lastCall()).toMatchObject({ status: 'error', attempts: 1 });
  });

  it('gives up after LLM_MAX_RETRIES (3) → 4 attempts in total', async () => {
    flaky.failures = [http503(), http503(), http503(), http503(), http503()];
    expect((await chat()).status).toBe(502);
    expect(flaky.calls).toBe(4);
    flaky.failures = [];
  });

  it('a stream that already sent a token is NOT retried (no duplicated text)', async () => {
    const streaming = new FlakyProvider([http503()], true);
    const streamApp = await createTestApp({ token: LLM_ADAPTER, value: streaming });
    const t = (await login(streamApp, 'alice', 'alice123')).access_token;
    const res = await request(streamApp.getHttpServer())
      .post('/chat/stream')
      .auth(t, { type: 'bearer' })
      .send(chatBody())
      .buffer(true)
      .parse((r, cb) => {
        let text = '';
        r.on('data', (c: Buffer) => (text += c.toString()));
        r.on('end', () => cb(null, text));
      });
    await streamApp.close();

    expect(streaming.calls).toBe(1);
    expect(res.body).toContain('event: token');
    expect(res.body).toContain('event: error');
  });

  it('a stream that failed BEFORE any token is retried', async () => {
    const streaming = new FlakyProvider([http503()]);
    const streamApp = await createTestApp({ token: LLM_ADAPTER, value: streaming });
    const t = (await login(streamApp, 'alice', 'alice123')).access_token;
    const res = await request(streamApp.getHttpServer())
      .post('/chat/stream')
      .auth(t, { type: 'bearer' })
      .send(chatBody());
    await streamApp.close();
    expect(streaming.calls).toBe(2);
    expect(res.text).toContain('event: done');
  });
});

describe('backoff (unit)', () => {
  it('full jitter stays within base * 2^attempt', () => {
    expect(backoffMs(0, 500, undefined, () => 0.999)).toBeLessThanOrEqual(500);
    expect(backoffMs(3, 500, undefined, () => 0.999)).toBeLessThanOrEqual(4000);
    expect(backoffMs(3, 500, undefined, () => 0)).toBe(0);
  });

  it('never retries sooner than Retry-After', () => {
    expect(backoffMs(0, 500, '2', () => 0)).toBe(2000);
  });
});
