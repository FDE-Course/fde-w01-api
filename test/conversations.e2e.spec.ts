import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SYSTEM_PROMPT } from '../src/chat/system-prompt';
import { LLM_PROVIDER, type ChatParams } from '../src/llm/llm-provider.interface';
import { MockProvider } from '../src/llm/mock.provider';
import { createTestApp, login, testPrisma } from './helpers';

describe('conversations (multi-turn, Postgres)', () => {
  let app: INestApplication;
  let alice: string;
  let admin: string;
  const prisma = testPrisma();
  const mock = new MockProvider(0);
  const chatSpy = vi.spyOn(mock, 'chat');

  const http = () => request(app.getHttpServer());
  const say = (token: string, id: string, content: string) =>
    http().post(`/conversations/${id}/chat`).auth(token, { type: 'bearer' }).send({ content });

  beforeAll(async () => {
    app = await createTestApp({ token: LLM_PROVIDER, value: mock });
    alice = (await login(app, 'alice', 'alice123')).access_token;
    admin = (await login(app, 'admin', 'admin123')).access_token;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('multi-turn: each call sends system prompt + history (in order) + the new message', async () => {
    const created = await http()
      .post('/conversations')
      .auth(alice, { type: 'bearer' })
      .send({ title: 'Trip planning' });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const first = await say(alice, id, 'first question');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      content: 'This is a mock answer to: first question',
      usage: { inputTokens: expect.any(Number), outputTokens: expect.any(Number) },
    });

    chatSpy.mockClear();
    await say(alice, id, 'second question');
    const sent = (chatSpy.mock.calls[0][0] as ChatParams).messages;
    expect(sent).toEqual([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: 'This is a mock answer to: first question' },
      { role: 'user', content: 'second question' },
    ]);

    // Stored history, oldest first.
    const msgs = await http().get(`/conversations/${id}/messages`).auth(alice, { type: 'bearer' });
    expect(msgs.body.items.map((m: { role: string }) => m.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);

    // Every LLM call is logged with its conversation.
    const calls = await prisma.llm_calls.findMany({ where: { conversation_id: id } });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ kind: 'chat', provider: 'mock', status: 'ok' });
  });

  it("someone else's conversation → 404 (not 403: don't confirm it exists)", async () => {
    const { body } = await http().post('/conversations').auth(alice, { type: 'bearer' }).send({});
    const asAdmin = await http()
      .get(`/conversations/${body.id}/messages`)
      .auth(admin, { type: 'bearer' });
    expect(asAdmin.status).toBe(404);
    expect((await say(admin, body.id, 'hi')).status).toBe(404);
  });

  it('lists only my conversations, newest first, with a cursor', async () => {
    const page1 = await http().get('/conversations?limit=1').auth(alice, { type: 'bearer' });
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(1);
    const page2 = await http()
      .get(`/conversations?limit=1&cursor=${page1.body.nextCursor}`)
      .auth(alice, { type: 'bearer' });
    expect(page2.body.items[0].id < page1.body.items[0].id).toBe(true); // older

    const mine = await http().get('/conversations').auth(admin, { type: 'bearer' });
    expect(mine.body.items).toEqual([]); // admin has none
  });
});
