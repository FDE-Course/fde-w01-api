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
process.env.ACCESS_TOKEN_TTL_SEC = '900';
