import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chatBody, createTestApp, login } from './helpers';

describe('GET /admin/usage', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('needs the admin scope (alice → 403)', async () => {
    const { access_token } = await login(app, 'alice', 'alice123');
    const res = await request(app.getHttpServer())
      .get('/admin/usage')
      .auth(access_token, { type: 'bearer' });
    expect(res.status).toBe(403);
  });

  it('admin sees totals per user and per model with p50/p95 latency and cost', async () => {
    const alice = (await login(app, 'alice', 'alice123')).access_token;
    await request(app.getHttpServer())
      .post('/chat')
      .auth(alice, { type: 'bearer' })
      .send(chatBody());

    const { access_token } = await login(app, 'admin', 'admin123');
    const res = await request(app.getHttpServer())
      .get('/admin/usage')
      .auth(access_token, { type: 'bearer' });

    expect(res.status).toBe(200);
    const aliceRow = res.body.byUser.find((r: { key: string }) => r.key === 'alice');
    expect(aliceRow).toMatchObject({
      calls: expect.any(Number),
      inputTokens: expect.any(Number),
      costUsd: expect.any(Number),
      p50LatencyMs: expect.any(Number),
      p95LatencyMs: expect.any(Number),
    });
    expect(aliceRow.costUsd).toBeGreaterThan(0); // mock-1 has (placeholder) prices
    expect(res.body.byModel.map((r: { key: string }) => r.key)).toContain('mock/mock-1');
  });
});
