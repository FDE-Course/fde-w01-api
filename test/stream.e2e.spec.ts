import type { INestApplication } from '@nestjs/common';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LLM_PROVIDER, type ChatParams } from '../src/llm/llm-provider.interface';
import { MockProvider } from '../src/llm/mock.provider';
import { createTestApp, login } from './helpers';

/** Parse a raw SSE body into [{ event, data }]. */
function parseSse(body: string) {
  return body
    .split('\n\n')
    .filter((block) => block.startsWith('event:'))
    .map((block) => ({
      event: block.match(/^event: (.*)$/m)![1],
      data: JSON.parse(block.match(/^data: (.*)$/m)![1]),
    }));
}

describe('POST /chat/stream (mock provider)', () => {
  let app: INestApplication;
  let token: string;
  // A real MockProvider (20 ms per word) with a spy, so we can inspect the
  // AbortSignal that the controller passes to provider.stream().
  const mock = new MockProvider(20);
  const streamSpy = vi.spyOn(mock, 'stream');
  const body = { messages: [{ role: 'user', content: 'one two three four five six seven eight' }] };

  beforeAll(async () => {
    app = await createTestApp({ token: LLM_PROVIDER, value: mock });
    await app.listen(0); // real port: the abort test needs a real socket
    token = (await login(app, 'alice', 'alice123')).access_token;
  });
  afterAll(async () => {
    await app.close();
  });

  it('streams text/event-stream: start, ≥1 token, then done', async () => {
    const res = await request(app.getHttpServer())
      .post('/chat/stream')
      .auth(token, { type: 'bearer' })
      .send(body)
      .buffer(true)
      .parse((r, cb) => {
        let text = '';
        r.on('data', (c: Buffer) => (text += c.toString()));
        r.on('end', () => cb(null, text));
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    const events = parseSse(res.body as string);
    expect(events[0].event).toBe('start');
    expect(events.filter((e) => e.event === 'token').length).toBeGreaterThanOrEqual(1);
    expect(events.at(-1)!.event).toBe('done');
    expect(events.at(-1)!.data.usage.outputTokens).toBeGreaterThan(0);
  });

  it('client disconnect mid-stream aborts the provider signal', async () => {
    streamSpy.mockClear();
    const { port } = app.getHttpServer().address() as AddressInfo;

    // Raw http.request so we can hang up after the first chunk, like Ctrl-C in curl.
    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        {
          port,
          method: 'POST',
          path: '/chat/stream',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        },
        (res) => {
          res.once('data', () => {
            req.destroy(); // 👋 client goes away
            resolve();
          });
        },
      );
      req.on('error', () => {}); // destroy() emits an error on the client side; expected
      req.on('timeout', reject);
      req.end(JSON.stringify(body));
    });

    const params = streamSpy.mock.calls[0][0] as ChatParams;
    await vi.waitFor(() => expect(params.signal?.aborted).toBe(true));
  });
});
