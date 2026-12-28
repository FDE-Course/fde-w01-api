# AGENTS.md

Instructions for AI coding agents (Claude Code, Codex, Cursor, Copilot, …) working in this repo.
Humans: start with `README.md`. The original requirements live in `BUILD_SPEC.md`.

---

## 1. What this repo is

`fde-w01-api` is a **teaching codebase** for Week 1 / Days 2–3 of an AI Forward Deployed Engineering
course. It is a small but production-shaped HTTP API that:

1. issues OAuth2-style JWTs (password + refresh_token grants, rotation, reuse detection),
2. protects routes with **authentication** (JWT guard → 401) and **authorization** (scopes guard → 403),
3. calls an LLM through a **provider-agnostic adapter layer** (OpenAI, Groq, Gemini, OpenRouter,
   Anthropic, or an offline mock),
4. streams tokens to the client over **SSE on POST**, with backpressure, heartbeat, timeout and
   client-disconnect → upstream abort,
5. (Day 3) stores users, conversations, messages and every LLM call in **Postgres** (plain-SQL
   migrations run at boot, Prisma as typed client),
6. (Day 3) uses **Redis** for a token-bucket rate limit, an LLM response cache, the refresh-token
   store and idempotency keys,
7. (Day 3) wraps the LLM in a **resilient client** (timeout, retries with jitter, cost tracking) and
   offers **structured extraction** (`/extract`) three ways with validation and repair.

It is used live in class. **Readability and teaching comments matter as much as correctness.**
Postgres and Redis run **locally** (no Docker in this repo — a deliberate deviation from
`BUILD_SPEC_D3.md`). There is no frontend framework.

## 2. Stack (fixed by the spec — do not swap)

| Concern         | Choice                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------- |
| Runtime         | Node ≥ 22, CommonJS output                                                                                      |
| Framework       | NestJS 11 on Express (`NestExpressApplication`)                                                                 |
| Language        | TypeScript strict, pinned **~6.0.3** (TS 7 native compiler has no JS API → breaks Nest CLI + typescript-eslint) |
| Package manager | pnpm 12 (`packageManager` field). Use `pnpm exec`, not `npx`                                                    |
| Validation      | Zod 4 + `nestjs-zod` (DTOs via `createZodDto`, global Zod pipe)                                                 |
| Config          | `@nestjs/config` + Zod env schema — app refuses to boot on bad env                                              |
| Auth            | `jose` (HS256 JWT), `bcryptjs`                                                                                  |
| LLM SDKs        | `openai` (for all OpenAI-compatible providers), `@anthropic-ai/sdk`                                             |
| IDs             | `ulid` (chat ids), `crypto.randomUUID` (jti / token family)                                                     |
| Tests           | Vitest + Supertest + `unplugin-swc` (SWC emits decorator metadata; esbuild doesn't)                             |
| Quality         | ESLint flat config, Prettier (singleQuote, trailingComma all, width 100), Husky + lint-staged                   |
| API client      | Bruno collection in `bruno/`                                                                                    |
| Database        | Postgres (local); **plain `.sql` migrations** in `db/migrations/` run by our own runner at boot                 |
| DB client       | **Prisma 7** (`prisma-client` generator, `moduleFormat cjs`, `@prisma/adapter-pg`); raw `pg` for the migrator   |
| Cache / limits  | Redis (local), **ioredis** — Lua scripts via `defineCommand`                                                    |
| Scripts runner  | `@swc-node/register` (keeps decorator metadata, unlike tsx/esbuild)                                             |

This is **not** FastAPI/Python. FastAPI is only used in class as a conceptual comparison.

## 3. Commands

```bash
pnpm install                # postinstall runs `prisma generate` → src/generated/prisma (gitignored)
cp .env.example .env        # class default is gemini; LLM_PROVIDER=mock works with no key
pnpm db:reset               # drop schema, migrate, seed (refuses in production)
pnpm dev                    # nest start --watch → http://localhost:3000
pnpm build && pnpm start    # compiled run (dist/main.js)
pnpm test                   # vitest run (e2e, uses the mock provider)
pnpm test:watch
pnpm lint                   # eslint .
pnpm typecheck              # tsc --noEmit
pnpm format                 # prettier --write .
pnpm demo:block             # event-loop blocking demo (needs the server running)
pnpm db:migrate | db:seed   # apply new migrations / upsert the 3 users
pnpm db:pull                # prisma db pull && prisma generate (after adding a migration)
pnpm eval:extract           # extraction reliability eval → evals/report.md
pnpm eval:prompts --versions v1,v2   # prompt eval → evals/triage/reports/<timestamp>.md (--provider mock = offline)
```

Local infra needed for `dev` **and** `test`: Postgres on :5432 with role `fde`/`fde` and databases
`fde` + `fde_test`, Redis on :6379 (see README "Day 3 setup").

**Definition of done for any change:** `pnpm lint && pnpm typecheck && pnpm test && pnpm build`
all pass. The Husky pre-commit hook runs lint-staged + typecheck.

`.env` is read **only at boot** — restart the dev server after editing it.

## 4. Layout

```
src/
  main.ts                    bootstrap: configureApp, static /public, shutdown hooks, boot log
  app.module.ts              ConfigModule (validate: validateEnv) + Llm/Auth/Chat modules;
                             PitfallsController only when NODE_ENV !== 'production'
  app.setup.ts               configureApp(): urlencoded parser, global Zod pipe
                             (400 {error:'validation_error', issues}), CORS for localhost
  config/env.schema.ts       Zod env schema; superRefine: key+model required unless provider=mock
  common/                    ids.ts (monotonic ULID), stable-json.ts, dependency-unavailable.ts (503)
  db/                        migrator.ts (advisory lock + checksums), migrations.runner.ts (onModuleInit),
                             pg-pool.ts, prisma.service.ts, seed.ts, db.cli.ts (db:migrate|seed|reset)
  redis/redis.module.ts      one ioredis client (REDIS token), enableOfflineQueue: false
  generated/prisma/          GENERATED by prisma generate — never edit, gitignored
  rate-limit/                token-bucket.lua.ts, rate-limit.service.ts, rate-limit.guard.ts (fail closed)
  idempotency/               idempotency.interceptor.ts (SET NX claim, replay, 409)
  llm-calls/llm-call-log.ts  one llm_calls row per provider call; never throws
  conversations/             multi-turn API (repository, service, controller, dto)
  extract/                   /extract: invoice.schema.ts, prompts.ts, validate.ts, business-rules.ts,
                             structured.types.ts, extract-calls.ts (ask → validate → repair → fallback,
                             logged; shared with /triage), extract.service.ts (pipeline + cache)
  triage/                    /triage: definitions.md, triage.schema.ts, triage.service.ts (reuses ExtractCalls)
  prompts/                   prompt-file.ts (parse + validate), prompt-registry.ts (loads prompts/ at boot)
  admin/                     GET /admin/usage (percentile_cont)
  health/health.controller.ts  GET /health → {status, uptimeSec, provider}
  llm/
    llm-provider.interface.ts  LlmProvider contract + LLM_PROVIDER Symbol DI token
    mock.provider.ts           offline provider, abortable sleep between tokens
    openai-compatible.provider.ts  ADAPTER for openai|groq|gemini|openrouter (one class, baseURL differs)
    anthropic.provider.ts      ADAPTER for Anthropic (system → top-level field, no temperature)
    upstream.error.ts          UpstreamError + toUpstreamError() (SDK errors → timeout|rate_limited|upstream_error)
    llm.module.ts              FACTORY: createLlmProvider(config) → LLM_ADAPTER; LLM_PROVIDER = resilient wrapper
    resilient-llm.ts           DECORATOR: timeout, retries (full jitter, Retry-After), attempts
    fallback-llm.ts            DECORATOR: primary → fallback model; shouldFallBack()
    retry-policy.ts            isRetryable, backoffMs, parseRetryAfterMs
    openai-extract.ts          json_mode / json_schema / tool_call request fields
    llm-cache.ts               response cache (temperature 0 only), fails open
    pricing.ts                 config/pricing.json → computeCostUsd (unknown model → null)
  auth/
    users.repository.ts        Postgres via Prisma (seeding is `pnpm db:seed`)
    refresh-token.store.ts     Redis store; Lua check-and-mark + family revocation
    token.service.ts           sign/verify, refresh rotation, family revocation on reuse
    auth.service.ts            password grant (dummy-hash timing defence), refresh grant
    auth.controller.ts         POST /auth/token (form or JSON), RFC 6749 shapes, Cache-Control: no-store
    dto/token-request.dto.ts   discriminated union on grant_type
    jwt-auth.guard.ts          Bearer → 401 + WWW-Authenticate
    scopes.guard.ts / scopes.decorator.ts   @RequireScopes → 403 insufficient_scope
    current-user.decorator.ts, auth-user.ts, oauth-error.ts, auth.module.ts
  chat/
    chat.controller.ts         POST /chat, POST /chat/stream (raw Express @Res for SSE)
    chat.service.ts            stateless chat(), streamMeta(), openStream(), recordStream()
    completion.service.ts      shared non-stream call: cache → call → cost → llm_calls
    sse-stream.ts              pipeLlmStreamToSse(): disconnect, backpressure, heartbeat, timeout → outcome
    history.ts, system-prompt.ts   multi-turn context: [system, ...last N, new user msg]
    sse.ts                     formatSseEvent, writeSseEvent (drain backpressure), startSse
    upstream-error.filter.ts   UpstreamError → 504 / 429 + Retry-After / 502
    dto/chat-request.dto.ts
  pitfalls/pitfalls.controller.ts  GET /pitfalls/block (hashSync) vs /pitfalls/ok (await hash)
test/
  global-setup.ts            once per run: reset fde_test schema, migrate, seed, flush Redis DB 15
  setup-env.ts               forces NODE_ENV=test, mock provider, test DB/Redis URLs, fast retries
  helpers.ts                 createTestApp(overrides?) (flushes Redis), login(), testPrisma(), chatBody()
  fakes.ts                   FlakyProvider + http429/400/503 UpstreamErrors
  *.e2e.spec.ts, migrator.spec.ts
public/stream.html           tiny browser demo: login + streamed chat + Stop button
bruno/                       requests 01-health … 15-triage-versions, env "local"
scripts/blocking-demo.sh     times /health while a blocking/non-blocking endpoint runs
scripts/eval-prompts.ts       prompt eval CLI; logic in scripts/eval/ (args, run, score, report)
scripts/eval-extract.ts      extraction eval (calls ExtractService directly)
prompts/<name>/<version>.md   versioned prompts — NEVER edit a used version, add the next one
db/migrations/*.sql          schema source of truth — NEVER edit an applied file
prisma/schema.prisma         generated by `pnpm db:pull` (don't hand-edit models)
config/pricing.json          USD per 1M tokens — placeholders, instructor fills public prices
evals/invoices/              20 synthetic invoices (.txt + expected .json); evals/report.md sample
BUILD_SPEC.md, BUILD_SPEC_D3.md, BUILD_SPEC_W02D1.md   the original specs (prettier-ignored — never reformat)
```

Keep each source file small (≤ ~150 lines; split by responsibility when a file grows).

## 5. HTTP API

| Method | Path                                                                        | Auth                                | Notes                                                                                                                                                                                                   |
| ------ | --------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`                                                                   | none                                | `{status, uptimeSec, provider}`                                                                                                                                                                         |
| POST   | `/auth/token`                                                               | none                                | `grant_type=password` (username, password, scope?) or `grant_type=refresh_token` (refresh_token). Form-encoded or JSON. Returns `{access_token, token_type:'Bearer', expires_in, refresh_token, scope}` |
| POST   | `/chat`                                                                     | Bearer + `chat:write`               | Body `{messages:[{role,content}], maxTokens?, temperature?}` → `{id:'chat_<ulid>', provider, model, content, usage, latencyMs}`                                                                         |
| POST   | `/chat/stream`                                                              | Bearer + `chat:write`               | SSE: `event: start` → many `event: token` → `event: done` (or `event: error`). `: ping` every 15 s                                                                                                      |
| POST   | `/conversations` · GET `/conversations` · GET `/conversations/:id/messages` | Bearer + `chat:write` / `chat:read` | create `{title?}` → 201; list newest first `?cursor&limit`; messages oldest first; another user's id → **404**                                                                                          |
| POST   | `/conversations/:id/chat` (`/stream`)                                       | Bearer + `chat:write`               | `{content, temperature?, maxTokens?}` → `{messageId, userMessageId, content, usage, costUsd, latencyMs}`; stream saves once at end, `[stopped]` on disconnect                                           |
| POST   | `/extract`                                                                  | Bearer + `chat:write`               | `{text, method}` → `{data, valid, method, repaired, errors, usage, costUsd, latencyMs}`                                                                                                                 |
| POST   | `/triage`                                                                   | Bearer + `chat:write`               | `{email, promptVersion?}` → `{data, valid, repaired, servedBy, errors, promptVersion, model, usage, cachedInputTokens, costUsd, latencyMs}`; unknown version → 400 `unknown_prompt_version`             |
| GET    | `/triage/versions`                                                          | Bearer + `chat:read`                | `[{version, description}]`                                                                                                                                                                              |
| GET    | `/admin/usage`                                                              | Bearer + `admin`                    | last 24 h `{windowHours, byUser, byModel}` with p50/p95 latency                                                                                                                                         |
| GET    | `/dev/triage-samples`                                                       | none, **non-prod only**             | `explore.jsonl` emails for the console                                                                                                                                                                  |
| GET    | `/pitfalls/*`                                                               | none, **non-prod only**             | event-loop blocking demo; 404 when `NODE_ENV=production`                                                                                                                                                |
| GET    | `/stream.html`                                                              | none                                | static demo page from `public/`                                                                                                                                                                         |

Rate limited (`RateLimit-*` headers): `/chat`, `/chat/stream`, conversation chat routes, `/extract`, `/triage`.
`Idempotency-Key` honoured on: `POST /chat`, `POST /conversations/:id/chat`, `POST /extract`, `POST /triage`.
`X-Cache: HIT|MISS` on the same four.

### Seeded users (Postgres, via `pnpm db:seed`; demo only)

| Username | Password  | Scopes                       |
| -------- | --------- | ---------------------------- |
| alice    | alice123  | `chat:read chat:write`       |
| viewer   | viewer123 | `chat:read` (→ 403 on chat)  |
| admin    | admin123  | `chat:read chat:write admin` |

(Check `src/db/seed.ts` for the source of truth.)

### Error contract — keep these shapes stable, tests and Bruno depend on them

| Situation                       | Status | Body / headers                                                                 |
| ------------------------------- | ------ | ------------------------------------------------------------------------------ |
| Bad request body                | 400    | `{error:'validation_error', issues:[…]}`                                       |
| Bad grant / wrong password      | 401    | `{error:'invalid_grant', error_description}`                                   |
| Unknown grant_type              | 400    | `{error:'unsupported_grant_type'}`                                             |
| Scope user doesn't have         | 400    | `{error:'invalid_scope'}`                                                      |
| Missing / bad / expired token   | 401    | `WWW-Authenticate: Bearer error="invalid_token", error_description="…"`        |
| Missing scope                   | 403    | `{error:'insufficient_scope'}` + `WWW-Authenticate … scope="…"`                |
| LLM timeout                     | 504    | `{error:'upstream_timeout', provider}`                                         |
| LLM rate-limited                | 429    | `{error:'rate_limited', provider}` + `Retry-After`                             |
| Any other LLM failure           | 502    | `{error:'upstream_error', provider}` — never leak upstream body or the API key |
| Our rate limit                  | 429    | `{error:'rate_limited'}` + `Retry-After` + `RateLimit-Limit/Remaining`         |
| Same Idempotency-Key in flight  | 409    | `{error:'request_in_progress'}` (replays carry `Idempotent-Replayed: true`)    |
| Provider rejects extract method | 422    | `{error:'method_not_supported', method, provider}`                             |
| Conversation not yours          | 404    | `{error:'not_found'}` (never 403 — don't confirm existence)                    |
| Redis down                      | 503    | `{error:'dependency_unavailable'}` — rate-limited routes fail CLOSED           |

Inside an SSE stream (headers already sent) errors become `event: error` with the same `error` codes.

## 6. Architecture & design decisions (read before changing these areas)

### LLM layer: Adapter + Factory (+ Strategy via DI)

- **Adapter:** every vendor SDK is wrapped behind `LlmProvider` (`chat()` + `async *stream()`).
  Controllers/services only ever see `LlmProvider`, never `openai` or `@anthropic-ai/sdk` types.
- **Factory:** `createLlmProvider(config)` in `llm.module.ts` picks the adapter from
  `LLM_PROVIDER`; Nest registers it with `useFactory` under the `LLM_PROVIDER` Symbol token.
- **Strategy:** which implementation runs is decided at boot by config; tests swap it with
  `overrideProvider(LLM_PROVIDER)`.
- **Adding a provider:** if it is OpenAI-compatible, add a base URL to `PROVIDER_BASE_URLS` and the
  name to `LLM_PROVIDERS` in `env.schema.ts` — no new class. Otherwise write a new adapter
  implementing `LlmProvider`, map its errors with `toUpstreamError(err, name, SdkClass)`, and add a
  `case` in the factory.
- Provider quirks already handled: `openai` gets `max_completion_tokens` and no temperature;
  Anthropic gets no temperature (current Claude models reject non-default values) and system
  messages moved to the top-level `system` field; OpenRouter gets `HTTP-Referer`/`X-Title` headers.
- Map SDK errors with `instanceof` against the SDK's own classes (`APIConnectionTimeoutError`,
  `APIUserAbortError`, `status === 429`). Do **not** match on `err.name` — SDK errors report `'Error'`.
  An `APIUserAbortError` must be rethrown untouched (it means _we_ aborted).

### Streaming (`chat.controller.ts` + `sse.ts`)

- SSE over **POST** using raw Express `@Res()`. Do **not** switch to Nest `@Sse()` (GET only) or
  `EventSource` (can't POST or send `Authorization`).
- Four concerns, all must keep working:
  1. **Backpressure** — if `res.write()` returns false, `await once(res, 'drain', {signal})`.
  2. **Heartbeat** — `: ping` comment every 15 s.
  3. **Timeout** — total-stream timer of `LLM_TIMEOUT_MS`, then abort + `event: error upstream_timeout`.
  4. **Client disconnect** — `res.on('close')` with `!res.writableFinished` → `AbortController.abort()`;
     the `signal` is passed all the way into the SDK call so the upstream request is cancelled.
     Use `res.on('close')`, **not** `req.on('close')` (the request side closes once the body is read).
- Always clear timers and `res.end()` in `finally`.

### Auth

- JWT HS256 via `jose`; `verify` pins `algorithms: ['HS256']`, issuer and audience.
- Claims: `sub, scope, iss, aud, iat, exp, jti, typ` (`access` | `refresh`) and `family` on refresh
  tokens. Access-token verification rejects `typ !== 'access'`.
- Refresh tokens **rotate**; presenting an already-used one revokes the whole family (stolen-token defence).
- Unknown username still runs `bcrypt.compare` against a dummy hash (timing-attack defence).
- Authentication (who are you → 401) and authorization (what may you do → 403) are separate guards.
  Keep them separate; it's a core teaching point.

### Day 3: database, Redis, resilience (read before changing these areas)

- **Migrations** are plain SQL run by `src/db/migrator.ts` under `pg_advisory_lock`; checksums
  stop boot if an applied file changed. Never `prisma migrate`. After a new migration run
  `pnpm db:pull` (regenerates `prisma/schema.prisma` + client).
- **Ids** are ULIDs from `newId()` (monotonic: same-millisecond ids still sort in order).
- **Prompts** live in `prompts/<name>/<version>.md`; the registry validates them at boot and a bad file
  or a wrong `TRIAGE_PROMPT_VERSION` stops the boot. `prompts/` is prettier-ignored: formatting would
  change the text the model sees.
- **`cachedInputTokens`** is the provider's prompt cache and sits outside `usage`, so existing response
  shapes don't change. `null` = not reported; never store a guessed 0.
- **Prompt eval:** `evals/triage/eval.jsonl` is the scoring set. Never copy its emails into a prompt;
  `test/prompt-leakage.spec.ts` fails if you do. Eval runs bypass the Redis response cache.
- **Redis Lua** (`defineCommand`): token bucket (uses Redis `TIME`) and refresh check-and-mark —
  both must stay atomic. The client has `enableOfflineQueue: false`, so a Redis outage fails fast.
- **Failure policy:** rate limit + idempotency + refresh store → 503 (fail closed); cache → treated as
  a miss (fail open); `llm_calls` logging → warn and continue (never fails the request).
- **LLM tokens:** `LLM_ADAPTER` = raw adapter, `LLM_PROVIDER` = `ResilientLlmProvider(adapter)`.
  SDK `maxRetries: 0`. Retry 429/5xx/network only; streams only before the first token; our timeout
  is not retried. Tests override `LLM_ADAPTER` to exercise retries, `LLM_PROVIDER` to bypass them.
- **Fallback:** `LLM_FALLBACK` = second provider or `null`. When set, `LLM_PROVIDER` =
  `FallbackLlmProvider(resilient primary, resilient fallback)`. Switches on timeout/429/5xx/network, never on
  400/401/403, never after a stream's first token. `ExtractCalls` also uses it when output is still
  invalid after the repair. Never cache a fallback answer.
- **`MOCK_FAIL_MODE`** breaks the primary mock only; env validation refuses it in production.
- **Cache** only at `temperature === 0` (extract always) — never streams.
- **Extract:** parse → Zod → at most ONE repair call → business rules (reported, not repaired).
  Provider 400 → 422 `method_not_supported`. Anthropic uses tool use for all three methods.

### Config

- All env is validated in `src/config/env.schema.ts`. Invalid env prints the bad keys and
  `process.exit(1)`. New env vars must be added there **and** to `.env.example`.
- Empty strings are treated as unset (`optionalString`).

## 7. Coding conventions

- **Comments: maximum, explanatory, for teaching.** Explain _why_, name the pattern/RFC, point out
  the pitfall being avoided. Keep the existing style (boxed headers in key files). Don't strip
  comments while refactoring.
- TypeScript strict, no `any` (use `unknown` + narrowing). Module/moduleResolution `nodenext`.
- DI tokens for interfaces are Symbols (`LLM_PROVIDER`). Inject with `@Inject(TOKEN)`.
- DTOs: Zod schema + `class XDto extends createZodDto(Schema)`; limits (lengths, counts) live in the schema.
- Never `console.log` in `src/` — use Nest `Logger`.
- Never log or return secrets: API keys, passwords, raw tokens, upstream error bodies.
- Prettier formats everything except `BUILD_SPEC.md`, `pnpm-lock.yaml`, `dist`, `public/stream.html`.

## 8. Testing

- All tests are e2e under `test/*.spec.ts`, booting the real Nest app with `createTestApp()`.
- They always use the **mock** provider (`test/setup-env.ts`) — tests must never call a paid API
  or need network.
- Time-based behaviour: `vi.useFakeTimers({ toFake: ['Date'] })` + `vi.setSystemTime(...)`
  (only fake `Date`, or Nest/HTTP internals hang).
- Disconnect test: `app.listen(0)` + raw `http.request`, destroy after first chunk, then
  `vi.waitFor(() => signal.aborted)`.
- Tests need local Postgres + Redis: `test/global-setup.ts` resets the `fde_test` DB and flushes
  Redis DB 15 once; `createTestApp()` flushes Redis per file. Override URLs with
  `TEST_DATABASE_URL` / `TEST_REDIS_URL`.
- Per-file env (e.g. small rate-limit capacity): set it in `vi.hoisted(() => …)` — AppModule reads env
  at import time.
- Never `return` from `beforeEach` (e.g. `beforeEach(() => spy.mockClear())`): Vitest treats a
  returned function as a teardown hook and calls it.
- Current count: 83 tests in 19 files. Add a test with every behaviour change.

## 9. Git workflow & tags (the class depends on these)

| Tag                | Contains                                                                                |
| ------------------ | --------------------------------------------------------------------------------------- |
| `w01d2-start`      | skeleton, env validation, /health                                                       |
| `w01d2-auth`       | token endpoint, JWT guard                                                               |
| `w01d2-scopes`     | scopes guard, /chat with mock                                                           |
| `w01d2-providers`  | real provider adapters + factory (branch `lab-start` points here)                       |
| `w01d2-stream`     | SSE streaming + disconnect abort                                                        |
| `w01d2-final`      | pitfalls demo, README, Bruno, stream.html fixes                                         |
| `w01d3-start`      | Day 3 env, DbModule/RedisModule connect at boot                                         |
| `w01d3-db`         | migrator, Prisma, users in Postgres, conversations, llm_calls                           |
| `w01d3-redis`      | refresh store, rate limit, cache, idempotency                                           |
| `w01d3-llm-client` | resilient client, pricing, conversation streaming, /admin/usage                         |
| `w01d3-structured` | /extract lab solution                                                                   |
| `w01d3-final`      | eval dataset + script, Bruno 07–12, README (`main` HEAD)                                |
| `w02d1-start`      | triage dataset, `/triage` with one hard-coded v1 prompt                                 |
| `w02d1-registry`   | `prompts/triage/` v1–v4, prompt registry, prompt version + cached tokens in `llm_calls` |
| `w02d1-eval`       | `pnpm eval:prompts`, reports, leakage test                                              |
| `w02d1-final`      | fallback model, `MOCK_FAIL_MODE`, console Triage panel, Bruno 14–15                     |

Branches: `lab-start` = `w01d2-providers`; `lab-d3-start` = `w01d3-llm-client` + `/extract` stub
(json_mode only, `TODO(lab)` markers, `.todo` tests); `lab-w02d1` = `w02d1-final` with only prompt v1 + `LAB.md`.

- Every tag must build and pass its tests from a clean clone.
- Don't rewrite history below `w01d3-final` or move tags without being asked (students check them out).
- Conventional commits (`feat(chat): …`, `fix(demo): …`). Don't commit `.env`, `dist/`, `node_modules/`.
- Don't push unless asked.

## 10. Safety rules for agents

- `.env` holds a real API key: never print it, `cat` it, commit it or paste it anywhere.
  To check it, print only whether a key is set.
- Don't expose the local server publicly (ngrok/cloudflared) without explicit approval — seeded
  passwords are public in this file and the LLM key's quota would be open to anyone.
- Don't kill dev servers you didn't start.
- `pnpm db:reset` wipes the `public` schema of `DATABASE_URL` — only ever against local dev.
  Tests use `fde_test`; never point `TEST_DATABASE_URL` at a database you care about.
- Switching providers is an `.env` change only (`LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`,
  optional `LLM_BASE_URL`), never a code change.

## 11. Known gotchas

- **Thinking models + timeout:** reasoning models (e.g. larger Gemini models) spend `maxTokens` and
  seconds on hidden thinking; first token can exceed `LLM_TIMEOUT_MS` → `upstream_timeout`.
  Use a flash-lite / non-thinking model for demos, or raise `LLM_TIMEOUT_MS`.
- **`window.prompt` clash:** in `public/stream.html` elements are looked up with `$('id')`
  (`getElementById`), never via implicit `window[id]` globals.
- **Double Send** in stream.html must abort the previous stream (`ctrl?.abort()`).
- **pnpm builds:** `@swc/core` is allowed in `pnpm-workspace.yaml` (`allowBuilds`); without it SWC
  has no native binary and tests fail.
- **Decorator metadata:** never switch Vitest back to esbuild — DI breaks silently (`undefined` deps).
- **Usage numbers:** if a provider doesn't return usage while streaming, the completion token count
  falls back to the chunk count (approximate).
- **Prisma imports:** the generator uses `importFileExtension = ""`; with `.js` imports the CJS
  loader (swc-node scripts) can't find the generated `.ts` files.
- **Gemini free tier:** 429s come without a `Retry-After` header, so backoff alone may not be enough
  in `eval:extract` — use `EVAL_DELAY_MS=4000`.

## 12. Out of scope (coming Week 2+) — don't add unless asked

Docker, RAG/tools, token-budget context trimming/summarisation, user registration, a real frontend.
