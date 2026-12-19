import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LLM_PROVIDER } from '../src/llm/llm-provider.interface';
import { MockProvider } from '../src/llm/mock.provider';
import { chatBody, createTestApp, login, testPrisma } from './helpers';

describe('LLM response cache (Redis)', () => {
  let app: INestApplication;
  let token: string;
  const prisma = testPrisma();
  const mock = new MockProvider(0);
  const chatSpy = vi.spyOn(mock, 'chat');
  const chat = (body: object) =>
    request(app.getHttpServer()).post('/chat').auth(token, { type: 'bearer' }).send(body);

  beforeAll(async () => {
    app = await createTestApp({ token: LLM_PROVIDER, value: mock });
    token = (await login(app, 'alice', 'alice123')).access_token;
  });
  beforeEach(() => {
    chatSpy.mockClear(); // braces: a function RETURNED from beforeEach becomes a teardown hook
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('temperature 0: second identical call is a HIT and the provider is called once', async () => {
    const body = chatBody('cache me', { temperature: 0 });
    const first = await chat(body);
    const second = await chat(body);

    expect(first.headers['x-cache']).toBe('MISS');
    expect(second.headers['x-cache']).toBe('HIT');
    expect(second.body.content).toBe(first.body.content);
    expect(chatSpy).toHaveBeenCalledTimes(1);

    // The hit is still logged — with cost 0 and response.cached = true.
    const [last] = await prisma.llm_calls.findMany({ orderBy: { id: 'desc' }, take: 1 });
    expect(last.response).toMatchObject({ cached: true });
    expect(Number(last.cost_usd)).toBe(0);
  });

  it('temperature 0.7: never cached', async () => {
    const body = chatBody('fresh please', { temperature: 0.7 });
    const first = await chat(body);
    const second = await chat(body);
    expect([first.headers['x-cache'], second.headers['x-cache']]).toEqual(['MISS', 'MISS']);
    expect(chatSpy).toHaveBeenCalledTimes(2);
  });
});
