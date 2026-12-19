import type { INestApplication } from '@nestjs/common';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LLM_PROVIDER } from '../src/llm/llm-provider.interface';
import { MockProvider } from '../src/llm/mock.provider';
import { createTestApp, login, testPrisma } from './helpers';

describe('POST /conversations/:id/chat/stream', () => {
  let app: INestApplication;
  let token: string;
  const prisma = testPrisma();
  const content = 'one two three four five six seven eight nine ten';

  const newConversation = async () =>
    (
      await request(app.getHttpServer())
        .post('/conversations')
        .auth(token, { type: 'bearer' })
        .send({})
    ).body.id as string;
  const lastAssistant = async (conversationId: string) =>
    prisma.messages.findFirst({
      where: { conversation_id: conversationId, role: 'assistant' },
      orderBy: { id: 'desc' },
    });

  beforeAll(async () => {
    app = await createTestApp({ token: LLM_PROVIDER, value: new MockProvider(20) });
    await app.listen(0); // real socket for the disconnect test
    token = (await login(app, 'alice', 'alice123')).access_token;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('streams start → tokens → done and saves the assistant message once, at the end', async () => {
    const id = await newConversation();
    const res = await request(app.getHttpServer())
      .post(`/conversations/${id}/chat/stream`)
      .auth(token, { type: 'bearer' })
      .send({ content });
    expect(res.text.startsWith('event: start')).toBe(true);
    expect(res.text).toContain('event: done');
    expect((await lastAssistant(id))?.content).toBe(`This is a mock answer to: ${content}`);
  });

  it('client disconnect → partial text saved with [stopped], llm_calls status aborted', async () => {
    const id = await newConversation();
    const { port } = app.getHttpServer().address() as AddressInfo;

    await new Promise<void>((resolve) => {
      const req = http.request(
        {
          port,
          method: 'POST',
          path: `/conversations/${id}/chat/stream`,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        },
        (res) => {
          let seen = '';
          res.on('data', (c: Buffer) => {
            seen += c.toString();
            if ((seen.match(/event: token/g) ?? []).length >= 2) {
              req.destroy(); // 👋 Stop button after two tokens
              resolve();
            }
          });
        },
      );
      req.on('error', () => {});
      req.end(JSON.stringify({ content }));
    });

    await vi.waitFor(async () => {
      const msg = await lastAssistant(id);
      expect(msg?.content).toMatch(/^This is.* \[stopped\]$/);
    });
    const call = await prisma.llm_calls.findFirst({ where: { conversation_id: id } });
    expect(call).toMatchObject({ kind: 'stream', status: 'aborted' });
  });
});
