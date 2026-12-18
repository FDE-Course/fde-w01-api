# W01 Day 3 — Build Spec for Claude Code

> **How to use this file:** in the Day 2 repo (`fde-w01-api`), check out `w01d2-final`, save this file as `BUILD_SPEC_D3.md`, run `claude`, and say:
> *"Read BUILD_SPEC_D3.md and extend the repo exactly as specified, phase by phase. Commit and tag at the end of each phase. Run the checks in each phase before moving on."*

---

## 0. Context (read first)

This continues the Day 2 teaching repo (NestJS 11, TypeScript strict, Zod, `jose` JWT with OAuth2 scopes, SSE streaming, provider layer with OpenAI-compatible / Anthropic / mock implementations). Read `BUILD_SPEC.md` and the current code before changing anything. **Keep every Day 2 API contract working** — the Bruno collection and Day 2 tests must still pass at every tag.

Day 3 is a 2-hour session covering:

1. **Postgres:** users, conversations, messages and an LLM call log; plain-SQL migrations applied at startup; Prisma as the typed client
2. **Redis:** token-bucket rate limiting, response cache, refresh-token store (moved from the in-memory `Map`), idempotency keys
3. **Production LLM client:** timeout, retries with exponential backoff + jitter, `Retry-After`, token counting and cost per request, storing every call for later evals
4. **Lab:** structured outputs three ways (JSON mode, JSON schema, tool calling) with Zod validation and a repair retry; measure reliability per method
5. End of class: Assignment 1 is set (see §12)

The class LLM is **Gemini** through its OpenAI-compatible endpoint (`LLM_PROVIDER=gemini`). Code must stay readable on a projector: small files, explicit names, comments only where they teach something.

## 1. Stack additions (fixed — do not substitute)

| Concern | Choice | Notes |
| --- | --- | --- |
| Database | PostgreSQL 17 — **local** install **or** [Neon](https://neon.com/) (serverless Postgres) | Same code path for both; only the env URLs differ (see section 3) |
| DB client | **Prisma ORM** (current stable) as the typed client | Prisma CLI is a **devDependency only**. If the installed Prisma major requires a driver adapter (Prisma 7+), use `@prisma/adapter-pg`. Follow the installed version's docs. |
| Migrations | **Plain `.sql` files** in `db/migrations/`, applied by our own runner **at API startup** | Do **not** run `prisma migrate` at runtime. `schema.prisma` is kept in sync with `prisma db pull` + `prisma generate` (script `db:pull`). |
| IDs | **ULID** strings (`ulid` package), stored as `char(26)` | Sortable by time, safe in URLs |
| Cache / rate limit | **Redis** — **local** install **or** [Upstash](https://upstash.com/) (serverless Redis), client **ioredis** for both | Upstash is used over its Redis protocol (`rediss://`), not the REST SDK, so the code is identical |
| Infra | Local services or hosted free tiers — **no Docker** | API runs on the host with `pnpm dev`; any mix works (e.g. Neon + local Redis) |
| Structured output schemas | **Zod 4** — use `z.toJSONSchema()` | If the installed `nestjs-zod` requires Zod 3, use `zod-to-json-schema` instead and note it in the README |

## 2. Environment additions (`.env.example`)

```dotenv
# --- Postgres: pick ONE block ---
# Local
DATABASE_URL=postgresql://fde:fde@localhost:5432/fde
# Neon: pooled URL for the app, direct (non-pooled) URL for the migrator
# DATABASE_URL=postgresql://<user>:<pw>@<ep>-pooler.<region>.aws.neon.tech/fde?sslmode=require
# DATABASE_URL_DIRECT=postgresql://<user>:<pw>@<ep>.<region>.aws.neon.tech/fde?sslmode=require

# --- Redis: pick ONE ---
REDIS_URL=redis://localhost:6379
# REDIS_URL=rediss://default:<token>@<name>.upstash.io:6379

# Tests: must point at different data than dev (boot refuses otherwise)
DATABASE_URL_TEST=postgresql://fde:fde@localhost:5432/fde_test   # or a Neon "test" branch
REDIS_URL_TEST=redis://localhost:6379/15                         # or a second Upstash database

# Rate limit (token bucket per user)
RATE_LIMIT_CAPACITY=20            # burst size
RATE_LIMIT_REFILL_PER_SEC=0.333   # ≈ 20 requests/minute

# LLM client
LLM_MAX_RETRIES=3
LLM_RETRY_BASE_MS=500
LLM_TIMEOUT_MS=30000
HISTORY_MAX_MESSAGES=20           # multi-turn context window
CACHE_TTL_SEC=3600
IDEMPOTENCY_TTL_SEC=86400
```

Extend the Zod env schema; the app must still refuse to boot on bad values. Set the class defaults to `LLM_PROVIDER=gemini` in `.env.example` (keep `mock` working when no key is set — boot must fail with a clear message if `gemini` is chosen without a key).

## 3. Postgres and Redis (local or hosted, no Docker)

Students choose per service. Document both options in the README.

### 3.1 Local (macOS shown; Linux uses the distro packages)

```bash
brew install postgresql@17 redis
brew services start postgresql@17
brew services start redis

createuser -s fde 2>/dev/null; psql -d postgres -c "ALTER USER fde WITH PASSWORD 'fde';"
createdb -O fde fde
createdb -O fde fde_test
```

### 3.2 Neon (Postgres)

1. Create a free project, Postgres 17, database `fde`.
2. Copy **both** connection strings: the **pooled** one (host contains `-pooler`) → `DATABASE_URL`, the **direct** one → `DATABASE_URL_DIRECT`. Both need `sslmode=require`.
3. Create a branch named `test` and put its URL in `DATABASE_URL_TEST`.

Rules for the code:
- The **migrator** connects with `DATABASE_URL_DIRECT ?? DATABASE_URL`. Comment: *"Session advisory locks don't survive a transaction-mode pooler (PgBouncer); migrations need a direct connection."*
- Prisma and the request path use `DATABASE_URL` (pooled is fine).
- Neon computes scale to zero: first connection after idle can take a second or two. Set connect timeout ≥ 10 s and note it in the README.

### 3.3 Upstash (Redis)

1. Create a free Redis database; copy the `rediss://` URL (TLS) → `REDIS_URL`.
2. Upstash has a single logical DB (no `/15` index), so create a **second** database for `REDIS_URL_TEST`, or use local Redis for tests.
3. ioredis must accept `rediss://` (TLS) URLs; set `maxRetriesPerRequest` and a connect timeout so a bad URL fails fast. Lua scripts (`EVAL`/`EVALSHA`) used by the token bucket work on Upstash — keep each script's keys in the `KEYS` array.
4. Free tier has a daily command limit — README note: run the e2e suite against local Redis if you hit it.

### 3.4 Scripts

Add scripts: `infra:check` (`tsx scripts/infra-check.ts` — connects with `pg` and `ioredis` using the same env URLs, so it works for local, Neon and Upstash without needing `psql`/`redis-cli`; prints which backend each is, e.g. `postgres: neon (pooled) ✓`, and fails with a clear message pointing at the README section), `db:migrate` (runs the runner standalone), `db:seed`, `db:reset` (drop schema, migrate, seed — refuse when `NODE_ENV=production`), `db:pull` (`prisma db pull && prisma generate`).

## 4. Database

### 4.1 Migration runner (`src/db/migrator.ts`)

- Reads `db/migrations/*.sql` sorted by filename (`0001_init.sql`, `0002_...`).
- Table `schema_migrations(name text primary key, checksum text not null, applied_at timestamptz default now())`.
- Wraps the whole run in **`pg_advisory_lock(<fixed bigint>)`** and unlocks in `finally`. Comment: *"If 3 instances start at once, only one migrates; the others wait, then see nothing to do."*
- Each file runs in its own transaction; on success insert its row.
- If an applied file's checksum changed, refuse to boot: *"Migration 0001_init.sql was edited after it was applied. Add a new migration instead."*
- Called from a `DbModule` provider's `onModuleInit` **before** the app starts listening. Log `migrations: applied 2, up to date 0`.
- Use the `pg` driver directly for the runner (Prisma is for queries).

### 4.2 Schema (`db/migrations/0001_init.sql`)

```sql
create table users (
  id            char(26) primary key,
  username      text unique not null,
  password_hash text not null,
  scopes        text[] not null,
  created_at    timestamptz not null default now()
);

create table conversations (
  id         char(26) primary key,
  user_id    char(26) not null references users(id) on delete cascade,
  title      text,
  created_at timestamptz not null default now()
);
create index on conversations (user_id, created_at desc);

create table messages (
  id              char(26) primary key,
  conversation_id char(26) not null references conversations(id) on delete cascade,
  role            text not null check (role in ('system','user','assistant')),
  content         text not null,
  created_at      timestamptz not null default now()
);
create index on messages (conversation_id, id);

-- every LLM call, kept for cost tracking and later evals (Week 4)
create table llm_calls (
  id              char(26) primary key,
  user_id         char(26) references users(id),
  conversation_id char(26) references conversations(id),
  kind            text not null,          -- chat | stream | extract
  provider        text not null,
  model           text not null,
  request         jsonb not null,          -- messages + params sent
  response        jsonb,                   -- content or parsed object
  status          text not null,           -- ok | error | aborted
  error           text,
  input_tokens    int,
  output_tokens   int,
  cost_usd        numeric(12,6),
  latency_ms      int,
  attempts        int not null default 1,
  created_at      timestamptz not null default now()
);
create index on llm_calls (user_id, created_at desc);
```

### 4.3 Users move to Postgres

- `UsersRepository` now reads Postgres via Prisma. Seed script (`db:seed`) inserts the three Day 2 users with the same passwords and scopes, idempotently (`upsert`).
- Remove the in-memory seeding from `onModuleInit`. Auth behaviour and tests stay identical.

## 5. Redis

Create `RedisModule` exporting one ioredis client (closed in `onModuleDestroy`). Log `redis: connected`.

### 5.1 Refresh-token store (replaces the Day 2 `Map`)

- `refresh:{jti}` → hash `{ userId, family, used }` with `EXPIRE` = refresh TTL.
- `family:{family}:revoked` → `"1"` with the same TTL when reuse is detected; every refresh checks it.
- Mark-used must be atomic: use a small Lua script or `WATCH/MULTI`, with a comment explaining the race (two parallel refreshes with the same token).

### 5.2 Rate limiting — token bucket in Lua (`src/rate-limit/`)

- `RateLimitGuard` applied to `POST /chat`, `POST /chat/stream`, conversation chat routes and `POST /extract`. Key: `rl:{userId}`.
- One **Lua script** (loaded with `defineCommand`) that reads `tokens` and `ts`, refills by `elapsed * refillPerSec` up to capacity, takes 1 token if available, writes back, sets `EXPIRE`. Comment why it must be Lua: read-modify-write across multiple API instances must be atomic.
- Use Redis `TIME` inside the script (not the API's clock) so instances with skewed clocks agree.
- On allow, set headers `RateLimit-Limit`, `RateLimit-Remaining`. On deny, `429` with `Retry-After` (seconds until 1 token is available) and `{ "error": "rate_limited" }`.

### 5.3 Response cache (`src/llm/llm-cache.ts`)

- Key: `llmcache:` + SHA-256 of `{provider, model, messages, temperature, maxTokens, schemaName?}` (stable JSON — sort keys).
- **Only cache when `temperature === 0`** and only for `chat()` / `extract()`, never for streams. Comment: *"At temperature > 0 the user expects a fresh answer; caching it changes product behaviour."*
- TTL from `CACHE_TTL_SEC`. Add header `X-Cache: HIT|MISS`. Cache hits are still logged in `llm_calls` with `cost_usd = 0` and `response.cached = true`.

### 5.4 Idempotency keys

- `IdempotencyInterceptor` for `POST` routes that create LLM calls (non-stream). If header `Idempotency-Key` is present:
  - `SET idem:{userId}:{key} "pending" NX EX <ttl>`. If it already exists and is `pending` → `409 { "error": "request_in_progress" }`. If it holds a stored response → return it with header `Idempotent-Replayed: true`.
  - On success store `{status, body}`; on error delete the key so the client can retry.
- Comment: retries from mobile clients and load balancers must not create duplicate messages or double-charge tokens.

## 6. Conversations API (multi-turn)

All routes need a valid access token; scopes as noted.

| Method | Path | Scope | Behaviour |
| --- | --- | --- | --- |
| POST | `/conversations` | `chat:write` | Body `{ title? }` → `201 { id, title, createdAt }` |
| GET | `/conversations` | `chat:read` | The caller's conversations, newest first, cursor pagination `?cursor=<ulid>&limit=20` |
| GET | `/conversations/:id/messages` | `chat:read` | Messages oldest first; `404` if the conversation is not the caller's (don't leak existence with 403) |
| POST | `/conversations/:id/chat` | `chat:write` | Body `{ content, temperature?, maxTokens? }`. Saves the user message, loads history, calls the LLM, saves the assistant message, returns `{ messageId, content, usage, costUsd, latencyMs }` |
| POST | `/conversations/:id/chat/stream` | `chat:write` | Same, streamed with the Day 2 SSE protocol. The assistant message is saved **once at the end**; on client disconnect save what was generated with `status = aborted` in `llm_calls` and the partial text as the message with a trailing `[stopped]` marker |

History rules (`src/chat/history.ts`):
- Load the last `HISTORY_MAX_MESSAGES` messages (by ULID order) + the new user message.
- Prepend a fixed system prompt from `src/chat/system-prompt.ts`.
- Comment: this is the simplest context window; token-budget trimming and summarisation come in Week 2.

Keep the stateless Day 2 `POST /chat` and `/chat/stream` unchanged (they now also log to `llm_calls`).

## 7. Production LLM client

Refactor without changing the `LlmProvider` interface used by controllers. Add `src/llm/resilient-llm.ts`, a wrapper provider that decorates any provider:

1. **Timeout:** `AbortSignal.any([callerSignal, AbortSignal.timeout(LLM_TIMEOUT_MS)])`.
2. **Retries:** up to `LLM_MAX_RETRIES` on 429, 500, 502, 503, 504 and network errors — **not** on 400/401/403/404 or validation errors. Delay = `min(cap, base * 2^attempt)` with **full jitter** (`random(0, delay)`). If the provider sent `Retry-After`, wait at least that long. Log each retry: `llm retry 2/3 after 812ms (429)`.
3. **Streaming rule:** retry a stream only if **no token has been sent to the client yet**. Comment why (the client would see duplicated text).
4. Disable the SDKs' built-in retries (`maxRetries: 0`) so retries happen in one place and are counted.
5. **Usage and cost:** `src/llm/pricing.ts` exports a table `{ [model]: { inputPerMTok, outputPerMTok } }` in USD, loaded from `config/pricing.json` (committed, instructor fills real prices; unknown model → cost `null` and a one-time warning). `costUsd = in/1e6 * inputPrice + out/1e6 * outputPrice`, rounded to 6 decimals.
6. **Call log:** every call (success, error, aborted, cached) writes one `llm_calls` row with request, response, tokens, cost, latency and `attempts`. Writing the log must never fail the user's request (catch and log).
7. `GET /admin/usage` (scope `admin`): totals per user and per model for the last 24 h — calls, tokens, cost, p50/p95 latency (SQL `percentile_cont`).

## 8. Structured outputs — the lab (`src/extract/`)

`POST /extract` (scope `chat:write`, rate limited, idempotency supported).

Request: `{ "text": "<invoice email or OCR text>", "method": "json_mode" | "json_schema" | "tool_call" }`

Target schema (`invoice.schema.ts`, Zod):

```ts
export const Invoice = z.object({
  invoiceNumber: z.string(),
  vendorName: z.string(),
  invoiceDate: z.string().describe("ISO date YYYY-MM-DD"),
  currency: z.string().length(3).describe("ISO 4217, e.g. INR, USD"),
  lineItems: z.array(z.object({
    description: z.string(),
    quantity: z.number().positive(),
    unitPrice: z.number().nonnegative(),
  })).min(1),
  subtotal: z.number().nonnegative(),
  tax: z.number().nonnegative(),
  total: z.number().nonnegative(),
});
```

Add `extract()` to `LlmProvider` (mock returns a fixed valid invoice):

| Method | How it calls the OpenAI-compatible API |
| --- | --- |
| `json_mode` | `response_format: { type: "json_object" }` + the schema described in the prompt |
| `json_schema` | `response_format: { type: "json_schema", json_schema: { name: "invoice", schema, strict: true } }` |
| `tool_call` | One tool `save_invoice` with the schema as parameters, `tool_choice` forcing it; read the arguments |

For Anthropic use tool calling for all three and note it in a comment.

**Validate and repair:** parse JSON → `Invoice.safeParse`. On failure, make **one** repair call that sends the model its previous output and the Zod error messages, asking for corrected JSON. Response:

```json
{ "data": { ... } | null, "valid": true, "method": "json_schema", "repaired": false,
  "errors": [], "usage": { ... }, "costUsd": 0.0004, "latencyMs": 900 }
```

Also add a business-rule check after Zod: `abs(subtotal + tax - total) < 0.01` and `sum(qty * unitPrice) ≈ subtotal`; report failures in `errors` without a repair call (comment: *schema-valid is not the same as correct*).

If a provider rejects a method (400 unsupported parameter), return `422 { "error": "method_not_supported", "method": ..., "provider": ... }` — the lab records this, it is a finding, not a bug.

### 8.1 Dataset and reliability script

- `evals/invoices/` with **20** synthetic invoice texts (`.txt`) and expected JSON (`.json`): mix of clean emails, messy OCR-like text, Indian GST invoices in INR, a USD invoice, one with missing tax, one with two currencies mentioned. All data is made up.
- `scripts/eval-extract.ts` (`pnpm eval:extract`): for each method × each invoice, call the service directly (no HTTP), and print a table: method, valid %, repaired %, field accuracy % (exact match on scalar fields, total within 0.01), avg latency, total cost, unsupported. Write `evals/report.md`. Respect the rate limit by running sequentially with a small delay.

## 9. Bruno additions

`07-conversation-create` (saves `conversation_id`), `08-conversation-chat`, `09-conversation-messages`, `10-extract` (with a sample invoice and `Idempotency-Key: {{$uuid}}`-style header — use a fixed value in a variable so the replay can be demoed), `11-rate-limit` (note in docs: use the Collection Runner with 25 iterations to see 429s), `12-admin-usage` (logs in as admin).

## 10. Tests (must pass at the final tag)

Run against whatever `DATABASE_URL_TEST` and `REDIS_URL_TEST` point to — local, a Neon `test` branch, or a second Upstash database (no Testcontainers, no Docker). Global setup drops and recreates the `public` schema in the test database, runs the migrator, and `FLUSHDB`s the test Redis index; refuse to run if the test URLs equal the dev URLs. Run e2e files serially (`--runInBand` / single fork) so they don't race on shared state.

- Migrator: applies once, second run applies nothing, edited checksum refuses to boot, two concurrent runs → one applies (advisory lock).
- Rate limit: 20 requests pass, 21st → 429 with `Retry-After`; after waiting, allowed again (use small capacity via env in tests).
- Cache: temperature 0 → second call `X-Cache: HIT` and provider called once; temperature 0.7 → never cached.
- Idempotency: same key twice → one provider call, second response `Idempotent-Replayed: true`; concurrent same key → 409.
- Retries: fake provider fails 429 twice then succeeds → 3 attempts recorded; 400 → no retry; stream that already sent a token → no retry.
- Conversations: multi-turn sends history in order; other user's conversation → 404.
- Extract (mock provider + a fake "bad then good" provider): repair path sets `repaired: true`; business-rule failure reported.
- All Day 2 tests still pass.

## 11. Phases, commits and tags

After each phase: `pnpm lint && pnpm typecheck && pnpm test`, conventional commit, annotated tag.

| Phase | Tag | Contents |
| --- | --- | --- |
| 1 | `w01d3-start` | Infra setup docs (local / Neon / Upstash) + `infra:check`, env additions, empty `DbModule`/`RedisModule` that connect and log, README "Day 3 setup". **Class starting point.** |
| 2 | `w01d3-db` | Migrator with advisory lock, `0001_init.sql`, Prisma client, users in Postgres + seed, conversations API (non-stream), `llm_calls` logging |
| 3 | `w01d3-redis` | Refresh store in Redis, token-bucket guard, response cache, idempotency interceptor |
| 4 | `w01d3-llm-client` | Resilient wrapper (timeout, retries, jitter, Retry-After), pricing + cost, conversation streaming with partial save, `/admin/usage` |
| 5 | `w01d3-structured` | `/extract` with three methods, validate + repair, business rules — **lab solution** |
| 6 | `w01d3-final` | Eval dataset + `eval:extract` script + sample `evals/report.md`, Bruno 07–12, README complete, all checks green |

Create branch `lab-d3-start` from `w01d3-llm-client` with `/extract` stubbed: route, DTO, `Invoice` schema and `json_mode` implemented; `json_schema`, `tool_call` and the repair loop left as `// TODO(lab)` with failing tests marked `.todo`. Keep `main` at `w01d3-final`.

## 12. README additions

1. Day 3 setup: choose local or Neon for Postgres and local or Upstash for Redis (section 3), fill `.env`, then `pnpm infra:check && pnpm db:reset && pnpm dev`
2. Data model diagram (Mermaid ER diagram)
3. Redis keys table (key pattern, type, TTL, purpose)
4. How retries, cache and idempotency interact (one short paragraph each)
5. Running the extraction eval and reading the report
6. **Assignment 1 checklist** (copy exactly):
   - JWT-protected API with `/chat` and `/chat/stream`
   - Conversation history in Postgres, multi-turn context sent to the LLM
   - Redis rate limit of 20 requests/minute per user, plus a response cache
   - Provider switchable by config across at least 2 providers (Gemini + one of Groq, OpenAI, Anthropic)
   - `/extract` returning validated JSON
   - Deployed publicly (Render, Railway or Fly.io) with a README and a cost-per-1k-requests estimate

## 13. Acceptance checklist (verify every item before finishing)

- [ ] `pnpm infra:check && pnpm db:reset && pnpm dev` works from a clean clone with **local** Postgres + Redis, and with **Neon + Upstash**
- [ ] Against Neon, migrations run over the direct URL and the advisory lock still serialises two starting processes
- [ ] Starting two API processes at once applies migrations exactly once
- [ ] Bruno Day 2 requests and 07–12 pass; 25 rapid `/chat` calls produce 429s with `Retry-After`
- [ ] Making Redis unreachable (`brew services stop redis` locally, or pointing `REDIS_URL` at a closed port for Upstash) makes rate-limited routes fail with `503 { "error": "dependency_unavailable" }` — decide and document fail-closed behaviour in a comment
- [ ] `pnpm eval:extract` runs against the mock provider offline and produces `evals/report.md`
- [ ] Every tag builds on its own; `lab-d3-start` exists
- [ ] No secrets committed; `config/pricing.json` contains only public list prices or placeholders
- [ ] No file in `src/` longer than ~150 lines
