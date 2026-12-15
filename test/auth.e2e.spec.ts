import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestApp, login } from './helpers';

describe('POST /auth/token', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('password grant (form-encoded) returns an access + refresh token pair', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/token')
      .type('form') // application/x-www-form-urlencoded, the real OAuth2 shape
      .send({ grant_type: 'password', username: 'alice', password: 'alice123' });

    expect(res.status).toBe(200);
    expect(res.body.token_type).toBe('Bearer');
    expect(res.body.access_token).toEqual(expect.any(String));
    expect(res.body.refresh_token).toEqual(expect.any(String));
    expect(res.body.expires_in).toBe(900);
    expect(res.body.scope).toBe('chat:read chat:write');
  });

  it('wrong password → 401 invalid_grant', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/token')
      .send({ grant_type: 'password', username: 'alice', password: 'nope' });

    expect(res.status).toBe(401);
    expect(res.body.error).toBe('invalid_grant');
  });

  it('asking for a scope the user does not have → 400 invalid_scope', async () => {
    const res = await request(app.getHttpServer()).post('/auth/token').type('form').send({
      grant_type: 'password',
      username: 'viewer',
      password: 'viewer123',
      scope: 'chat:write',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_scope');
  });

  it('refresh rotates the pair; reusing an old refresh token revokes the whole family', async () => {
    const first = await login(app, 'alice', 'alice123');
    const refresh = (token: string) =>
      request(app.getHttpServer())
        .post('/auth/token')
        .type('form')
        .send({ grant_type: 'refresh_token', refresh_token: token });

    // 1. Normal rotation: old refresh token -> brand new pair.
    const second = await refresh(first.refresh_token);
    expect(second.status).toBe(200);
    expect(second.body.refresh_token).not.toBe(first.refresh_token);

    // 2. Replay the OLD (already used) token — what an attacker with a stolen copy would do.
    const replay = await refresh(first.refresh_token);
    expect(replay.status).toBe(401);
    expect(replay.body.error).toBe('invalid_grant');

    // 3. Reuse detection revoked the family: the legit NEW token is dead too.
    const afterRevoke = await refresh(second.body.refresh_token);
    expect(afterRevoke.status).toBe(401);
  });

  it('expired access token → 401 with WWW-Authenticate header', async () => {
    const { access_token } = await login(app, 'alice', 'alice123');

    // Fake ONLY Date (not setTimeout etc., which would freeze the HTTP stack)
    // and jump 16 minutes ahead — past the 15-minute access-token TTL.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);

    const res = await request(app.getHttpServer())
      .post('/chat')
      .auth(access_token, { type: 'bearer' })
      .send({ messages: [{ role: 'user', content: 'hi' }] });

    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toContain('error="invalid_token"');
    expect(res.headers['www-authenticate']).toContain('Token expired');
  });
});
