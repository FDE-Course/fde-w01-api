import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LLM_ADAPTER,
  type ExtractParams,
  type ExtractResult,
} from '../src/llm/llm-provider.interface';
import { MOCK_TRIAGE, MockProvider } from '../src/llm/mock.provider';
import { createTestApp, login, testPrisma } from './helpers';

/** Answers from a script (one per call), then falls back to the real mock answer. */
class ScriptedTriage extends MockProvider {
  seen: ExtractParams[] = [];
  script: string[] = [];
  cachedInputTokens?: number;
  override async extract(params: ExtractParams): Promise<ExtractResult> {
    this.seen.push(params);
    const raw = this.script.shift();
    if (raw === undefined) return super.extract(params);
    const usage = { inputTokens: 100, outputTokens: 50 };
    return { raw, usage, cachedInputTokens: this.cachedInputTokens };
  }
}

describe('POST /triage', () => {
  let app: INestApplication;
  let token: string;
  const fake = new ScriptedTriage();
  let n = 0; // unique email per test → no cache hits between tests
  const triage = (email = `Where is my order? (${n++})`, as = token, promptVersion?: string) =>
    request(app.getHttpServer())
      .post('/triage')
      .auth(as, { type: 'bearer' })
      .send({ email, promptVersion });

  beforeAll(async () => {
    app = await createTestApp({ token: LLM_ADAPTER, value: fake });
    token = (await login(app, 'alice', 'alice123')).access_token;
  });
  afterAll(async () => {
    await app.close();
  });

  it('valid answer → 200 with the labels, asked for with the triage schema', async () => {
    fake.seen = [];
    const res = await triage();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      data: MOCK_TRIAGE,
      valid: true,
      repaired: false,
      errors: [],
      model: 'mock-1',
      promptVersion: 'v4', // TRIAGE_PROMPT_VERSION default
      cachedInputTokens: null, // the mock doesn't report it: null, not 0
    });
    expect(fake.seen).toHaveLength(1);
    expect(fake.seen[0].schema.name).toBe('triage');
  });

  it('category outside the enum → one repair call, usage of both calls added up', async () => {
    fake.seen = [];
    const good = JSON.stringify(MOCK_TRIAGE);
    fake.script = [JSON.stringify({ ...MOCK_TRIAGE, category: 'refund_approved' }), good];
    const res = await triage();
    expect(res.body).toMatchObject({ valid: true, repaired: true });
    expect(res.body.usage).toEqual({ inputTokens: 200, outputTokens: 100 });
    expect(fake.seen).toHaveLength(2);
    expect(fake.seen[1].messages.at(-1)?.content).toContain('category:');
  });

  it('still invalid after the repair → 200, valid: false, data: null, Zod errors', async () => {
    fake.script = ['not json', JSON.stringify({ ...MOCK_TRIAGE, orderId: '48213' })];
    const res = await triage();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: null, valid: false, repaired: false });
    expect(res.body.errors).toEqual([expect.stringMatching(/^orderId:/)]);
  });

  it('same email again → X-Cache HIT, no provider call, costs nothing', async () => {
    await triage('cache me');
    fake.seen = [];
    const res = await triage('cache me');
    expect(res.headers['x-cache']).toBe('HIT');
    expect(res.body.costUsd).toBe(0);
    expect(fake.seen).toHaveLength(0);
  });

  it('promptVersion picks the prompt AND the output method; versions never share a cache entry', async () => {
    fake.seen = [];
    const v1 = await triage('same email', token, 'v1');
    const v4 = await triage('same email', token, 'v4');
    expect([v1.body.promptVersion, v4.body.promptVersion]).toEqual(['v1', 'v4']);
    expect(v4.headers['x-cache']).toBe('MISS');
    expect(fake.seen.map((p) => p.method)).toEqual(['json_mode', 'json_schema']);
    expect(fake.seen.map((p) => p.messages.length)).toEqual([2, 8]); // v4: + 3 example pairs
    expect(fake.seen[1].temperature).toBe(0);
  });

  it('unknown version → 400 listing the known ones', async () => {
    const res = await triage('hello', token, 'v99');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'unknown_prompt_version', version: 'v99' });
    expect(res.body.available).toContain('v1');
  });

  it('GET /triage/versions → readable with chat:read only', async () => {
    const viewer = (await login(app, 'viewer', 'viewer123')).access_token;
    const res = await request(app.getHttpServer())
      .get('/triage/versions')
      .auth(viewer, { type: 'bearer' });
    expect(res.status).toBe(200);
    expect(res.body[0]).toEqual({ version: 'v1', description: expect.any(String) });
  });

  it('logs prompt name, version and cached tokens, for the repair call too', async () => {
    fake.cachedInputTokens = 30;
    fake.script = ['not json', JSON.stringify(MOCK_TRIAGE)];
    const res = await triage('log me please', token, 'v3');
    fake.cachedInputTokens = undefined;
    expect(res.body.cachedInputTokens).toBe(60); // both calls

    const prisma = testPrisma();
    const rows = await prisma.llm_calls.findMany({
      where: { kind: 'triage' },
      orderBy: { id: 'desc' },
      take: 2,
    });
    await prisma.$disconnect();
    for (const row of rows) {
      expect(JSON.stringify(row.request)).toContain('log me please');
      expect(row).toMatchObject({
        status: 'ok',
        prompt_name: 'triage',
        prompt_version: 'v3',
        cached_input_tokens: 30,
      });
    }
  });

  it('empty email → 400; no token → 401; chat:read only → 403', async () => {
    expect((await triage('   ')).status).toBe(400);
    expect((await request(app.getHttpServer()).post('/triage').send({ email: 'x' })).status).toBe(
      401,
    );
    const viewer = (await login(app, 'viewer', 'viewer123')).access_token;
    expect((await triage('hello', viewer)).status).toBe(403);
  });
});
