import type { INestApplication } from '@nestjs/common';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REDIS } from '../src/redis/redis.module';
import { chatBody, createTestApp, login } from './helpers';

describe('Redis down → fail closed', () => {
  let app: INestApplication;
  let token: string;

  beforeAll(async () => {
    app = await createTestApp();
    token = (await login(app, 'alice', 'alice123')).access_token;
    // Simulate `brew services stop redis`: the app's client loses its connection.
    // With enableOfflineQueue: false every command now fails immediately.
    app.get<Redis>(REDIS).disconnect();
  });
  afterAll(async () => {
    await app.close();
  });

  it('rate-limited routes answer 503 dependency_unavailable (no unmetered LLM spend)', async () => {
    const res = await request(app.getHttpServer())
      .post('/chat')
      .auth(token, { type: 'bearer' })
      .send(chatBody());
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('dependency_unavailable');
  });

  it('health stays up (it does not depend on Redis)', async () => {
    expect((await request(app.getHttpServer()).get('/health')).status).toBe(200);
  });
});
