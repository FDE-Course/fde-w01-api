import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LLM_ADAPTER } from '../src/llm/llm-provider.interface';
import { MOCK_TRIAGE, MockProvider } from '../src/llm/mock.provider';
import { FlakyProvider, http400, http503 } from './fakes';
import { chatBody, createTestApp, login, testPrisma } from './helpers';

// Env is read when AppModule is imported, so it is set here, before the imports run.
vi.hoisted(() => {
  process.env.LLM_FALLBACK_PROVIDER = 'mock';
  process.env.MOCK_FAIL_MODE = 'error'; // breaks the primary mock only
});

/** Rejects our request: the kind of error a fallback must NOT hide. */
class BadRequestProvider extends MockProvider {
  override async extract(): Promise<never> {
    throw http400();
  }
}

describe('fallback model', () => {
  const prisma = testPrisma();
  let app: INestApplication | undefined;
  let token: string;
  const start = async (primary?: MockProvider) => {
    app = await createTestApp(primary && { token: LLM_ADAPTER, value: primary });
    token = (await login(app, 'alice', 'alice123')).access_token;
  };
  const post = (path: string, body: object) =>
    request(app!.getHttpServer()).post(path).auth(token, { type: 'bearer' }).send(body);
  const lastCalls = (take: number) => prisma.llm_calls.findMany({ orderBy: { id: 'desc' }, take });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });
  beforeAll(() => prisma.$connect());
  afterAll(() => prisma.$disconnect());

  it('MOCK_FAIL_MODE=error → the fallback answers, is logged, and is not cached', async () => {
    await start(); // the real wiring: both providers built from env
    const res = await post('/triage', { email: 'Where is my order?' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: MOCK_TRIAGE, valid: true, servedBy: 'fallback' });
    expect((await lastCalls(1))[0]).toMatchObject({ status: 'ok', served_by: 'fallback' });

    const again = await post('/triage', { email: 'Where is my order?' });
    expect(again.headers['x-cache']).toBe('MISS'); // the primary gets another chance
  });

  it('/chat falls back too, with an unchanged response shape', async () => {
    await start();
    const res = await post('/chat', chatBody('Hello'));
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(
      ['content', 'id', 'latencyMs', 'model', 'provider', 'usage'].sort(),
    );
    expect((await lastCalls(1))[0].served_by).toBe('fallback');
  });

  it('still invalid after the repair → the fallback answers; usage covers all three calls', async () => {
    await start(new MockProvider(0, 'invalid_json'));
    const res = await post('/triage', { email: 'Where is my order?' });
    expect(res.body).toMatchObject({ valid: true, repaired: false, servedBy: 'fallback' });
    expect(res.body.usage.outputTokens).toBeGreaterThan(80); // 3 answers of about 30 tokens
    const rows = await lastCalls(3);
    expect(rows.map((r) => r.served_by)).toEqual(['fallback', 'primary', 'primary']);
  });

  it('400 from the primary → no fallback: our request is wrong, and must be fixed', async () => {
    await start(new BadRequestProvider());
    const res = await post('/triage', { email: 'Where is my order?' });
    expect(res.status).toBe(422);
    expect((await lastCalls(1))[0]).toMatchObject({ status: 'error', served_by: null });
  });

  it('a stream falls back before the first token', async () => {
    await start(new FlakyProvider([http503(), http503(), http503(), http503()]));
    const res = await post('/chat/stream', chatBody('Hi'));
    expect(res.text).toContain('event: done');
    // The row is written after the response has ended, so give it a moment.
    await vi.waitFor(async () =>
      expect((await lastCalls(1))[0]).toMatchObject({ kind: 'stream', served_by: 'fallback' }),
    );
  });

  it('a stream never switches model after the first token', async () => {
    await start(new FlakyProvider([http503()], true));
    const res = await post('/chat/stream', chatBody('Hi'));
    expect(res.text).toContain('event: error');
    expect(res.text).not.toContain('event: done');
  });
});
