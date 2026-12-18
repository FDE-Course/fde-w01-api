import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LLM_PROVIDER, type ChatParams } from '../src/llm/llm-provider.interface';
import { MockProvider } from '../src/llm/mock.provider';
import { chatBody, createTestApp, login } from './helpers';

/** A mock whose chat() takes 300 ms, so two requests can overlap. */
class SlowMock extends MockProvider {
  override async chat(params: ChatParams) {
    await sleep(300);
    return super.chat(params);
  }
}

describe('Idempotency-Key', () => {
  let app: INestApplication;
  let token: string;
  const mock = new SlowMock(0);
  const chatSpy = vi.spyOn(mock, 'chat');
  const chat = (key: string) =>
    request(app.getHttpServer())
      .post('/chat')
      .auth(token, { type: 'bearer' })
      .set('Idempotency-Key', key)
      .send(chatBody('pay once'));

  beforeAll(async () => {
    app = await createTestApp({ token: LLM_PROVIDER, value: mock });
    token = (await login(app, 'alice', 'alice123')).access_token;
  });
  beforeEach(() => {
    chatSpy.mockClear(); // braces: a function RETURNED from beforeEach becomes a teardown hook
  });
  afterAll(async () => {
    await app.close();
  });

  it('same key twice → one provider call; the retry is a replay', async () => {
    const first = await chat('key-1');
    const retry = await chat('key-1');

    expect(first.status).toBe(200);
    expect(retry.status).toBe(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body).toEqual(first.body); // same id, same content
    expect(chatSpy).toHaveBeenCalledTimes(1);
  });

  it('concurrent requests with the same key → one runs, the other gets 409', async () => {
    const [a, b] = await Promise.all([chat('key-2'), chat('key-2')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((r) => r.status === 409)!.body).toEqual({ error: 'request_in_progress' });
    expect(chatSpy).toHaveBeenCalledTimes(1);
  });

  it('a failed request releases the key so the client can retry', async () => {
    const bad = await request(app.getHttpServer())
      .post('/chat')
      .auth(token, { type: 'bearer' })
      .set('Idempotency-Key', 'key-3')
      .send({ messages: [] }); // 400 validation_error
    expect(bad.status).toBe(400);
    expect((await chat('key-3')).status).toBe(200);
  });
});
