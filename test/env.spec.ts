import { describe, expect, it } from 'vitest';
import { envSchema } from '../src/config/env.schema';

const base = {
  JWT_SECRET: 'x'.repeat(32),
  DATABASE_URL: 'postgresql://localhost/x',
  REDIS_URL: 'redis://localhost',
};
const badKeys = (env: Record<string, string>) =>
  envSchema.safeParse({ ...base, ...env }).error?.issues.map((i) => i.path.join('.')) ?? [];

describe('env validation: fallback', () => {
  it('empty LLM_FALLBACK_PROVIDER = disabled; mock needs no key', () => {
    expect(badKeys({ LLM_FALLBACK_PROVIDER: '' })).toEqual([]);
    expect(badKeys({ LLM_FALLBACK_PROVIDER: 'mock' })).toEqual([]);
  });

  it('a real fallback needs its own model and key, even when the primary is the mock', () => {
    expect(badKeys({ LLM_PROVIDER: 'mock', LLM_FALLBACK_PROVIDER: 'groq' })).toEqual([
      'LLM_FALLBACK_API_KEY',
      'LLM_FALLBACK_MODEL',
    ]);
  });

  it('MOCK_FAIL_MODE is refused in production', () => {
    expect(badKeys({ MOCK_FAIL_MODE: 'error', NODE_ENV: 'production' })).toEqual([
      'MOCK_FAIL_MODE',
    ]);
  });
});
