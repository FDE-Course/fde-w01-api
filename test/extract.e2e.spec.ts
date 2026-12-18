import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LLM_ADAPTER, type ExtractResult } from '../src/llm/llm-provider.interface';
import { MOCK_INVOICE, MockProvider } from '../src/llm/mock.provider';
import { http400 } from './fakes';
import { createTestApp, login } from './helpers';

/** A provider whose extract() answers come from a script (one per call). */
class ScriptedExtractor extends MockProvider {
  calls = 0;
  script: Array<string | Error> = [];
  override async extract(): Promise<ExtractResult> {
    this.calls++;
    const next = this.script.shift() ?? JSON.stringify(MOCK_INVOICE);
    if (next instanceof Error) throw next;
    return { raw: next, usage: { inputTokens: 100, outputTokens: 50 } };
  }
}

describe('POST /extract', () => {
  let app: INestApplication;
  let token: string;
  const fake = new ScriptedExtractor();
  let n = 0; // unique text per test → no cache hits between tests
  const extract = (method = 'json_schema', text = `Invoice #${n++} from Acme ...`) =>
    request(app.getHttpServer())
      .post('/extract')
      .auth(token, { type: 'bearer' })
      .send({ text, method });

  beforeAll(async () => {
    app = await createTestApp({ token: LLM_ADAPTER, value: fake });
    token = (await login(app, 'alice', 'alice123')).access_token;
  });
  afterAll(async () => {
    await app.close();
  });

  it('valid on the first try → valid, not repaired, no errors', async () => {
    fake.calls = 0;
    const res = await extract('json_mode');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      data: MOCK_INVOICE,
      valid: true,
      method: 'json_mode',
      repaired: false,
      errors: [],
      usage: { inputTokens: 100, outputTokens: 50 },
    });
    expect(fake.calls).toBe(1);
  });

  it('bad then good → ONE repair call, repaired: true', async () => {
    fake.calls = 0;
    const missingTotal: Record<string, unknown> = { ...MOCK_INVOICE };
    delete missingTotal.total;
    fake.script = [JSON.stringify(missingTotal), JSON.stringify(MOCK_INVOICE)];
    const res = await extract('tool_call');
    expect(res.body).toMatchObject({ valid: true, repaired: true, errors: [] });
    expect(res.body.usage).toEqual({ inputTokens: 200, outputTokens: 100 }); // both calls
    expect(fake.calls).toBe(2);
  });

  it('still invalid after the repair → valid: false with the Zod errors', async () => {
    fake.script = ['not json at all', '{"invoiceNumber": 42}'];
    const res = await extract();
    expect(res.body.valid).toBe(false);
    expect(res.body.data).toBeNull();
    expect(res.body.errors).toEqual(
      expect.arrayContaining([expect.stringMatching(/^invoiceNumber:/)]),
    );
  });

  it('schema-valid but the numbers do not add up → business-rule errors, no repair call', async () => {
    fake.calls = 0;
    fake.script = [JSON.stringify({ ...MOCK_INVOICE, total: 9999 })];
    const res = await extract();
    expect(res.body.valid).toBe(true);
    expect(res.body.repaired).toBe(false);
    expect(res.body.errors).toEqual([expect.stringContaining('!= total (9999)')]);
    expect(fake.calls).toBe(1);
  });

  it('provider rejects the method (400) → 422 method_not_supported', async () => {
    fake.script = [http400()];
    const res = await extract('json_schema');
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      error: 'method_not_supported',
      method: 'json_schema',
      provider: 'mock',
    });
  });

  it('same text + method again → X-Cache HIT, no provider call', async () => {
    const text = 'Invoice INV-77, cache me';
    await extract('json_mode', text);
    fake.calls = 0;
    const res = await extract('json_mode', text);
    expect(res.headers['x-cache']).toBe('HIT');
    expect(res.body.costUsd).toBe(0);
    expect(fake.calls).toBe(0);
  });

  it('unknown method → 400 validation_error', async () => {
    expect((await extract('yaml_please')).status).toBe(400);
  });
});
