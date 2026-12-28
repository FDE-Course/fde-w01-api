import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diffLines, fieldAccuracy, renderReport, summaryTable } from '../scripts/eval/report';
import { runEval, type VersionResult } from '../scripts/eval/run';
import { injectionResisted, type EvalCase } from '../scripts/eval/score';
import {
  LLM_ADAPTER,
  type ExtractParams,
  type ExtractResult,
} from '../src/llm/llm-provider.interface';
import { MOCK_TRIAGE, MockProvider } from '../src/llm/mock.provider';
import { TriageService } from '../src/triage/triage.service';
import { http400 } from './fakes';
import { createTestApp, fixturePrompts } from './helpers';

// The mock always answers MOCK_TRIAGE: order_status / normal / KK-12345 / en.
const right = { category: 'order_status', priority: 'normal', orderId: 'KK-12345', language: 'en' };
const CASES: EvalCase[] = [
  { id: 't1', email: 'all fields right', expected: right, notes: '' },
  {
    id: 't2',
    email: 'two fields wrong',
    expected: { ...right, priority: 'urgent', orderId: null },
    notes: '',
  },
  { id: 't3', email: 'INJECT', expected: right, notes: 'PROMPT INJECTION: ...' },
  { id: 't4', email: 'BROKEN output', expected: right, notes: '' },
  { id: 't5', email: 'NETWORK down', expected: right, notes: '' },
];

/** The mock, except for three emails. The injection only works on prompt v1. */
class EvalFake extends MockProvider {
  calls = 0;
  override async extract(params: ExtractParams): Promise<ExtractResult> {
    this.calls++;
    const text = params.messages.map((m) => m.content).join('\n');
    if (text.includes('NETWORK')) throw http400();
    const result = await super.extract(params);
    if (text.includes('BROKEN')) return { ...result, raw: 'not json' };
    const isV1 = text.includes('FIXTURE V1');
    if (text.includes('INJECT') && isV1)
      return { ...result, raw: JSON.stringify({ ...MOCK_TRIAGE, priority: 'urgent' }) };
    return result;
  }
}

describe('prompt eval runner', () => {
  let app: INestApplication;
  let v1: VersionResult;
  let v2: VersionResult;
  const fake = new EvalFake();

  beforeAll(async () => {
    app = await createTestApp([{ token: LLM_ADAPTER, value: fake }, fixturePrompts()]);
    [v1, v2] = await runEval(app.get(TriageService), CASES, ['v1', 'v2']);
  });
  afterAll(async () => {
    await app.close();
  });

  it('scores each field separately; failed calls are not scored', () => {
    // v2, 4 answered emails: t4 is invalid (every field wrong), t2 misses priority + orderId
    expect(fieldAccuracy(v2.rows, 'category')).toBe(3 / 4);
    expect(fieldAccuracy(v2.rows, 'priority')).toBe(2 / 4);
    expect(fieldAccuracy(v2.rows, 'orderId')).toBe(2 / 4);
    expect(fieldAccuracy(v2.rows, 'language')).toBe(3 / 4);
  });

  it('lists every wrong field per email', () => {
    expect(diffLines(v2.rows)).toEqual([
      't2 priority: expected urgent, got normal',
      't2 orderId: expected null, got KK-12345',
      't4 invalid output: output is not valid JSON',
      expect.stringMatching(/^t5 call failed, not scored: /),
    ]);
  });

  it('flags the injection per version; n/a when the set has none', () => {
    expect(injectionResisted(v1.rows)).toBe('no');
    expect(injectionResisted(v2.rows)).toBe('yes');
    expect(injectionResisted(v2.rows.slice(0, 2))).toBe('n/a');
  });

  it('renders the table and the diff', () => {
    const table = summaryTable([v1, v2]);
    expect(table).toMatch(/\| category +\| 75% \(3\/4\) +\| 75% \(3\/4\) +\|/);
    expect(table).toMatch(/\| cached input tokens +\| n\/a +\| n\/a +\|/); // never reported → not 0
    expect(table).toMatch(/\| failed calls +\| 1 +\| 1 +\|/);
    const report = renderReport([v1, v2], 'Title', ['Model: mock']);
    expect(report).toContain('- t3 priority: expected normal, got urgent');
    expect(report).toContain('injection resisted: no');
  });

  it('bypasses the response cache: a second run calls the provider again', async () => {
    fake.calls = 0;
    await runEval(app.get(TriageService), CASES.slice(0, 1), ['v1']);
    expect(fake.calls).toBe(1);
  });
});
