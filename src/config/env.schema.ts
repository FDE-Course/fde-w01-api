import { z } from 'zod';

/**
 * TEACHING POINT — "fail fast on bad config".
 *
 * process.env is a bag of untyped strings. Instead of sprinkling
 * `process.env.X ?? 'default'` across the codebase, we validate ALL of it once,
 * at boot, with a Zod schema. If anything is wrong the app refuses to start and
 * tells you exactly which keys are broken — far better than a 500 at 3 a.m.
 *
 * Bonus: `z.infer` gives us a typed `Env` object for free (see ConfigService<Env>).
 */

// The list of LLM providers we know how to talk to. `mock` needs no network.
export const LLM_PROVIDERS = [
  'openai',
  'groq',
  'gemini',
  'openrouter',
  'anthropic',
  'mock',
] as const;
export type LlmProviderName = (typeof LLM_PROVIDERS)[number];

// `.env` files often contain `KEY=` (empty). Treat empty strings as "not set".
const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

export const envSchema = z
  .object({
    PORT: z.coerce.number().int().positive().default(3000), // coerce: env values are strings
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

    // JWT — HS256 needs a strong shared secret; 32 chars is our minimum.
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_ISSUER: z.string().default('fde-course'),
    JWT_AUDIENCE: z.string().default('fde-chat-api'),
    ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().positive().default(900),
    REFRESH_TOKEN_TTL_SEC: z.coerce.number().int().positive().default(604800),

    // LLM
    LLM_PROVIDER: z.enum(LLM_PROVIDERS).default('mock'),
    LLM_MODEL: optionalString,
    LLM_API_KEY: optionalString,
    LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
    LLM_BASE_URL: optionalString.pipe(z.url().optional()),
    LLM_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
    LLM_RETRY_BASE_MS: z.coerce.number().int().positive().default(500),

    // Week 2 — a second model for when the first one fails. Empty = no fallback.
    LLM_FALLBACK_PROVIDER: optionalString.pipe(z.enum(LLM_PROVIDERS).optional()),
    LLM_FALLBACK_MODEL: optionalString,
    LLM_FALLBACK_API_KEY: optionalString,
    // Breaks the PRIMARY mock on purpose, to demo the fallback. Not allowed in production.
    MOCK_FAIL_MODE: optionalString.pipe(z.enum(['error', 'invalid_json']).optional()),

    // Day 3 — infrastructure. Both are REQUIRED: the API cannot run without them.
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),

    // Token-bucket rate limit, per user. Defaults ≈ 20 requests/minute with a burst of 20.
    RATE_LIMIT_CAPACITY: z.coerce.number().int().positive().default(20),
    RATE_LIMIT_REFILL_PER_SEC: z.coerce.number().positive().default(0.333),

    HISTORY_MAX_MESSAGES: z.coerce.number().int().positive().default(20),
    CACHE_TTL_SEC: z.coerce.number().int().positive().default(3600),
    IDEMPOTENCY_TTL_SEC: z.coerce.number().int().positive().default(86400),

    // Week 2 — which prompts/triage/<version>.md /triage serves by default.
    TRIAGE_PROMPT_VERSION: z.string().default('v1'),
  })
  // superRefine = cross-field rules. "API key is required" depends on ANOTHER
  // field's value, which a per-field validator cannot express.
  .superRefine((env, ctx) => {
    for (const prefix of ['LLM', 'LLM_FALLBACK'] as const) {
      const provider = env[`${prefix}_PROVIDER`];
      if (!provider || provider === 'mock') continue; // mock runs offline, no key needed
      for (const key of [`${prefix}_API_KEY`, `${prefix}_MODEL`] as const) {
        if (env[key]) continue;
        const hint = `required when ${prefix}_PROVIDER=${provider} (${prefix}_PROVIDER=mock runs offline)`;
        ctx.addIssue({ code: 'custom', path: [key], message: hint });
      }
    }
    if (env.MOCK_FAIL_MODE && env.NODE_ENV === 'production') {
      const message = 'is a demo switch, not allowed in production';
      ctx.addIssue({ code: 'custom', path: ['MOCK_FAIL_MODE'], message });
    }
  });

// The validated, typed shape of our configuration.
export type Env = z.infer<typeof envSchema>;

/**
 * Passed to `ConfigModule.forRoot({ validate })`. Nest calls it with the raw
 * merged env (.env file + real environment) and uses whatever we return.
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    // Print every broken key (never the values — they may be secrets) and exit.
    console.error('\n❌ Invalid environment configuration:');
    for (const issue of result.error.issues) {
      console.error(`   - ${issue.path.join('.') || '(root)'}: ${issue.message}`);
    }
    console.error('   Fix your .env (see .env.example) and restart.\n');
    process.exit(1);
  }
  return result.data;
}
