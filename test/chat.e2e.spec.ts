import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, login } from './helpers';

describe('POST /chat (mock provider)', () => {
  let app: INestApplication;
  const body = { messages: [{ role: 'user', content: 'Hello' }] };

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('no token → 401', async () => {
    const res = await request(app.getHttpServer()).post('/chat').send(body);
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toContain('Bearer');
  });

  it('viewer (chat:read only) → 403 insufficient_scope', async () => {
    const { access_token } = await login(app, 'viewer', 'viewer123');
    const res = await request(app.getHttpServer())
      .post('/chat')
      .auth(access_token, { type: 'bearer' })
      .send(body);

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('insufficient_scope');
    expect(res.headers['www-authenticate']).toContain('scope="chat:write"');
  });

  it('alice (chat:write) → 200 with content and usage', async () => {
    const { access_token } = await login(app, 'alice', 'alice123');
    const res = await request(app.getHttpServer())
      .post('/chat')
      .auth(access_token, { type: 'bearer' })
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body.id).toMatch(/^chat_/);
    expect(res.body.provider).toBe('mock');
    expect(res.body.content).toBe('This is a mock answer to: Hello');
    expect(res.body.usage).toEqual({
      inputTokens: expect.any(Number),
      outputTokens: expect.any(Number),
    });
  });

  it('invalid body (empty messages, temperature 5) → 400 validation_error', async () => {
    const { access_token } = await login(app, 'alice', 'alice123');
    const res = await request(app.getHttpServer())
      .post('/chat')
      .auth(access_token, { type: 'bearer' })
      .send({ messages: [], temperature: 5 });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('validation_error');
    const paths = res.body.issues.map((i: { path: string[] }) => i.path.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['messages', 'temperature']));
  });
});
