import { TEST_DATABASE_URL, TEST_REDIS_URL } from './test-urls';

/**
 * Runs before every test file (see vitest.config.ts → setupFiles).
 * ConfigModule validates env the moment AppModule is imported, so the env
 * must be in place BEFORE any test imports the app. Tests always use the
 * offline mock provider — no network, no API key, no cost.
 */
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.LLM_PROVIDER = 'mock';
process.env.LLM_API_KEY = '';
process.env.LLM_MODEL = '';
process.env.LLM_FALLBACK_PROVIDER = ''; // fallback tests switch these on per file
process.env.MOCK_FAIL_MODE = '';
process.env.TRIAGE_PROMPT_VERSION = 'v1';
process.env.ACCESS_TOKEN_TTL_SEC = '900';

// Day 3: local Postgres + Redis, prepared by test/global-setup.ts.
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.REDIS_URL = TEST_REDIS_URL;
process.env.RATE_LIMIT_CAPACITY ??= '1000'; // high by default; rate-limit tests lower it
process.env.LLM_RETRY_BASE_MS = '1'; // retries back off in ms, not seconds, in tests
