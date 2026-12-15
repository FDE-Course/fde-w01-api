import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from './helpers';

describe('POST /auth/token', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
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
});
