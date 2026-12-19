import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chatBody, createTestApp, login } from './helpers';

// A SMALL bucket for this file: 5 requests burst, refilling 1 token per second.
// vi.hoisted runs before the imports, i.e. before AppModule reads the env.
vi.hoisted(() => {
  process.env.RATE_LIMIT_CAPACITY = '5';
  process.env.RATE_LIMIT_REFILL_PER_SEC = '1';
});

describe('rate limit (token bucket in Redis)', () => {
  let app: INestApplication;
  let token: string;
  const chat = () =>
    request(app.getHttpServer()).post('/chat').auth(token, { type: 'bearer' }).send(chatBody());

  beforeAll(async () => {
    app = await createTestApp();
    token = (await login(app, 'alice', 'alice123')).access_token;
  });
  afterAll(async () => {
    await app.close();
  });

  it('capacity requests pass, the next one is 429 with Retry-After; after waiting it passes', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await chat();
      expect(res.status).toBe(200);
      expect(res.headers['ratelimit-limit']).toBe('5');
      expect(res.headers['ratelimit-remaining']).toBe(String(4 - i));
    }

    const denied = await chat();
    expect(denied.status).toBe(429);
    expect(denied.body).toEqual({ error: 'rate_limited' });
    expect(Number(denied.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    await new Promise((r) => setTimeout(r, 1100)); // one token refills
    expect((await chat()).status).toBe(200);
  });

  it('buckets are per user: viewer-free admin is unaffected by alice', async () => {
    const admin = (await login(app, 'admin', 'admin123')).access_token;
    const res = await request(app.getHttpServer())
      .post('/chat')
      .auth(admin, { type: 'bearer' })
      .send(chatBody());
    expect(res.status).toBe(200);
  });
});
