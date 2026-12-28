# fde-w01-api

Teaching codebase for **Week 1, Days 2–3** of the AI Forward Deployed Engineering course.
A NestJS API with OAuth2-style JWT auth + scopes, a pluggable LLM layer and SSE streaming (Day 2),
plus Postgres, Redis, a production LLM client and structured outputs (Day 3).

```
client ──HTTP──▶ NestJS API ──▶ ResilientLlmProvider ──▶ adapter ──▶ Gemini / Groq / OpenAI / OpenRouter / Anthropic / mock
                   │  guards: JwtAuthGuard → ScopesGuard → RateLimitGuard (Redis)
                   │  pipe:   Zod validation      interceptor: Idempotency-Key (Redis)
                   ├─ Postgres: users, conversations, messages, llm_calls (SQL migrations at boot)
                   └─ Redis:    rate limit, response cache, refresh tokens, idempotency keys
```

## Quick start

Needs **local Postgres and Redis** — see [Day 3 setup](#day-3-setup) for the one-time install.

```bash
pnpm i
cp .env.example .env   # set LLM_MODEL + LLM_API_KEY for Gemini, or LLM_PROVIDER=mock (offline)
pnpm db:reset          # migrate + seed alice / viewer / admin
pnpm dev               # http://localhost:3000
```

Then open <http://localhost:3000/health>, the streaming demo page at <http://localhost:3000/stream.html>,
or the Day 3 test console at <http://localhost:3000/console.html> (login, conversations, `/extract`,
rate-limit burst, `/admin/usage`; every response is tagged CACHE HIT / LLM CALL / REPLAY / RATE LIMITED
and expands to its full headers and body).

Checks: `pnpm lint && pnpm typecheck && pnpm test` (tests use the offline mock provider, the
`fde_test` database and Redis DB 15). The API client collection is in `bruno/` (open it in Bruno and
pick the `local` environment).

## Day 3 setup

Day 3 adds **Postgres** (users, conversations, messages, LLM call log) and **Redis** (rate limit,
cache, refresh tokens, idempotency). Both run **locally on your machine** — this repo ships no
Docker files (a deliberate deviation from `BUILD_SPEC_D3.md`, which uses Docker Compose).
In short: `pnpm db:reset && pnpm dev`.

```bash
# macOS (Homebrew) — any Postgres ≥ 16 and Redis ≥ 7 work (Postgres.app is fine too)
brew install postgresql@17 redis
brew services start postgresql@17 && brew services start redis

# one-time: the role + databases used by .env.example and the tests
psql -d postgres -c "create role fde login password 'fde'" \
  -c "create database fde owner fde" -c "create database fde_test owner fde"

cp .env.example .env   # then set LLM_MODEL + LLM_API_KEY (Gemini), or LLM_PROVIDER=mock
pnpm db:reset         # drop + migrate + seed the 3 users (refuses when NODE_ENV=production)
pnpm dev               # logs: db: connected · migrations: … · redis: connected
```

| Script            | What it does                                                                    |
| ----------------- | ------------------------------------------------------------------------------- |
| `pnpm db:migrate` | apply new `db/migrations/*.sql` (the API also does this at boot)                |
| `pnpm db:seed`    | upsert alice / viewer / admin (idempotent)                                      |
| `pnpm db:reset`   | drop schema `public`, migrate, seed — never in production                       |
| `pnpm db:pull`    | `prisma db pull && prisma generate`: refresh the typed client after a migration |

Tests use the `fde_test` database and Redis logical DB 15 (override with `TEST_DATABASE_URL` /
`TEST_REDIS_URL`), so they never touch your dev data.

## Switching to a real LLM

Change three lines in `.env` (`LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`) and restart. **No code changes.**
The factory in `src/llm/llm.module.ts` picks the adapter.

| `LLM_PROVIDER` | Get a key                         | Suggested `LLM_MODEL`                | Adapter                        |
| -------------- | --------------------------------- | ------------------------------------ | ------------------------------ |
| `groq`         | console.groq.com → API Keys       | `openai/gpt-oss-120b`                | OpenAiCompatibleProvider       |
| `openrouter`   | openrouter.ai → Keys              | any model ID ending in `:free`       | OpenAiCompatibleProvider       |
| `gemini`       | aistudio.google.com → Get API key | a current Flash model from AI Studio | OpenAiCompatibleProvider       |
| `openai`       | platform.openai.com → API keys    | a small current model                | OpenAiCompatibleProvider       |
| `anthropic`    | platform.claude.com → API keys    | `claude-haiku-5-5`                   | AnthropicProvider              |
| `mock`         | —                                 | —                                    | MockProvider (offline, no key) |

`LLM_BASE_URL` overrides the default base URL (e.g. a local Ollama or vLLM server speaking the OpenAI API).

### Design patterns in the LLM layer: Adapter **and** Factory

- **Adapter**: each provider class wraps one vendor SDK and exposes the same `LlmProvider` interface
  (`chat()` + `stream()`). Vendor quirks live inside the adapter: Anthropic's separate `system` field,
  OpenAI's `max_completion_tokens`, and SDK error classes translated into our `UpstreamError`.
- **Factory**: the Nest `useFactory` provider reads the env and builds exactly one adapter.
- Together they give **Strategy via DI**: `ChatService` depends only on the interface, so the
  implementation is chosen by config.
- **Decorator** (Day 3): `ResilientLlmProvider` wraps whichever adapter the factory built
  (`LLM_ADAPTER` → `LLM_PROVIDER`) and adds timeout, retries and attempt counting — same interface
  in, same interface out.

## Day 3 API

| Method | Path                              | Scope        | Notes                                                                                                                                         |
| ------ | --------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/conversations`                  | `chat:write` | `{ title? }` → `201 { id, title, createdAt }`                                                                                                 |
| GET    | `/conversations?cursor=&limit=20` | `chat:read`  | newest first, `{ items, nextCursor }`                                                                                                         |
| GET    | `/conversations/:id/messages`     | `chat:read`  | oldest first; another user's id → `404`                                                                                                       |
| POST   | `/conversations/:id/chat`         | `chat:write` | `{ content, temperature?, maxTokens? }` → `{ messageId, content, usage, costUsd, latencyMs }`                                                 |
| POST   | `/conversations/:id/chat/stream`  | `chat:write` | Day 2 SSE protocol; answer saved once at the end, `[stopped]` on disconnect                                                                   |
| POST   | `/extract`                        | `chat:write` | `{ text, method: json_mode \| json_schema \| tool_call }` → `{ data, valid, repaired, errors, usage, costUsd, latencyMs }`                    |
| GET    | `/admin/usage`                    | `admin`      | last 24 h per user and per model: calls, tokens, cost, p50/p95 latency                                                                        |
| POST   | `/triage`                         | `chat:write` | Week 2: `{ email, promptVersion? }` → `{ data, valid, repaired, errors, promptVersion, model, usage, cachedInputTokens, costUsd, latencyMs }` |
| GET    | `/triage/versions`                | `chat:read`  | the prompt versions in `prompts/triage/`: `[{ version, description }]`                                                                        |

`POST /chat`, `/chat/stream`, the conversation chat routes, `/extract` and `/triage` are rate limited.
`POST /chat`, `POST /conversations/:id/chat`, `POST /extract` and `POST /triage` accept `Idempotency-Key`.

New errors: `429 { error: "rate_limited" }` + `Retry-After` · `409 { error: "request_in_progress" }` ·
`422 { error: "method_not_supported", method, provider }` · `503 { error: "dependency_unavailable" }`
when Redis is down (rate-limited routes **fail closed**: no counting = no paid LLM calls).

## Data model

Schema source of truth: `db/migrations/*.sql`, applied by `src/db/migrator.ts` at boot (advisory
lock, checksums, one transaction per file). Never edit an applied file — add `0002_….sql`, then
`pnpm db:pull` to refresh the Prisma client.

```mermaid
erDiagram
    users ||--o{ conversations : owns
    conversations ||--o{ messages : contains
    users ||--o{ llm_calls : made
    conversations ||--o{ llm_calls : "context of"
    users {
        char26 id PK
        text username UK
        text password_hash
        text_array scopes
        timestamptz created_at
    }
    conversations {
        char26 id PK
        char26 user_id FK
        text title
        timestamptz created_at
    }
    messages {
        char26 id PK
        char26 conversation_id FK
        text role "system | user | assistant"
        text content
        timestamptz created_at
    }
    llm_calls {
        char26 id PK
        char26 user_id FK
        char26 conversation_id FK
        text kind "chat | stream | extract | triage"
        text provider
        text model
        jsonb request
        jsonb response
        text status "ok | error | aborted"
        int input_tokens
        int cached_input_tokens "null = not reported"
        text prompt_name
        text prompt_version
        text served_by "primary | fallback"
        int output_tokens
        numeric cost_usd
        int latency_ms
        int attempts
    }
```

## Redis keys

| Key pattern               | Type                                   | TTL                           | Purpose                                          |
| ------------------------- | -------------------------------------- | ----------------------------- | ------------------------------------------------ |
| `rl:{userId}`             | hash `{tokens, ts}`                    | time to refill the bucket     | token-bucket rate limit (Lua, Redis `TIME`)      |
| `llmcache:{sha256}`       | string (JSON)                          | `CACHE_TTL_SEC` (1 h)         | LLM response cache, temperature 0 only           |
| `refresh:{jti}`           | hash `{userId, family, used}`          | `REFRESH_TOKEN_TTL_SEC` (7 d) | refresh-token store; atomic check-and-mark (Lua) |
| `family:{family}:revoked` | string `"1"`                           | `REFRESH_TOKEN_TTL_SEC`       | set on refresh-token reuse → whole family dead   |
| `idem:{userId}:{key}`     | string `"pending"` or `{status, body}` | `IDEMPOTENCY_TTL_SEC` (24 h)  | idempotent replays                               |

## How retries, cache and idempotency interact

**Retries** live in one place, `ResilientLlmProvider` (SDK retries are off). It retries 429, 5xx
and network errors up to `LLM_MAX_RETRIES` times with exponential backoff and full jitter, never
sooner than the provider's `Retry-After`; 4xx and our own timeout are not retried. Streams are retried
only before the first token. The attempt count is stored in `llm_calls.attempts`.

**The cache** sits _in front of_ the provider: a hit never reaches the retry logic and costs $0.
Only `temperature: 0` requests (and `/extract`, which always runs at 0) are cached; streams never
are. Hits are still logged (`cost_usd = 0`, `response.cached = true`), so usage reports stay honest.

**Idempotency** is an interceptor, so it runs _after_ the guards (auth, scopes, rate limit — a
replay still spends one rate-limit token) and _before_ the handler: a replayed `Idempotency-Key`
returns the stored response without touching the cache or the provider. A request that fails
releases its key, so the client can retry — and that retry may then be served by the cache or go
through the retry policy as usual.

## Extraction eval

```bash
LLM_PROVIDER=mock pnpm eval:extract     # offline: always 100% valid, low accuracy (one fixed invoice)
pnpm eval:extract                       # the provider in .env (Gemini in class)
EVAL_DELAY_MS=4000 pnpm eval:extract    # free tiers: stay under the requests-per-minute limit
```

The script runs every method × the 20 synthetic invoices in `evals/invoices/` (`.txt` input +
expected `.json`) through `ExtractService` directly and writes `evals/report.md`:

- **valid %** — output passed the Zod schema (after at most one repair call)
- **repaired %** — the first answer was invalid and the repair call fixed it
- **field accuracy %** — the 7 scalar fields vs. the expected JSON (money within 0.01)
- **unsupported** — the provider rejected the method (`422 method_not_supported`): a finding, not a bug
- **errors** — calls that still failed after retries (on a free tier, usually 429s: raise `EVAL_DELAY_MS`)

Read the _Misses_ section per method: which invoices and which fields went wrong.

## curl cookbook

```bash
# 1. Get a token (form-encoded, the real OAuth2 shape)
curl -s -X POST localhost:3000/auth/token \
  -d grant_type=password -d username=alice -d password=alice123
TOKEN=$(curl -s -X POST localhost:3000/auth/token -d grant_type=password \
  -d username=alice -d password=alice123 | node -pe 'JSON.parse(require("fs").readFileSync(0)).access_token')

# 2. Chat
curl -s -X POST localhost:3000/chat -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"messages":[{"role":"user","content":"Hello"}]}'

# 3. Stream (-N disables curl's buffering so tokens appear as they arrive)
curl -N -X POST localhost:3000/chat/stream -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"messages":[{"role":"user","content":"Hello"}]}'

# 4. Refresh (rotation). Run it twice with the SAME token to trigger reuse detection → 401
curl -s -X POST localhost:3000/auth/token -d grant_type=refresh_token -d refresh_token=<refresh_token>

# 5. Viewer has only chat:read → 403 insufficient_scope
VIEWER=$(curl -s -X POST localhost:3000/auth/token -d grant_type=password \
  -d username=viewer -d password=viewer123 | node -pe 'JSON.parse(require("fs").readFileSync(0)).access_token')
curl -i -X POST localhost:3000/chat -H "Authorization: Bearer $VIEWER" \
  -H 'Content-Type: application/json' -d '{"messages":[{"role":"user","content":"hi"}]}'
```

```bash
# 6. Day 3: a conversation, then an idempotent extract (send it twice → Idempotent-Replayed: true)
CONV=$(curl -s -X POST localhost:3000/conversations -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"title":"demo"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
curl -s -X POST localhost:3000/conversations/$CONV/chat -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"content":"My name is Priya"}'
curl -si -X POST localhost:3000/extract -H "Authorization: Bearer $TOKEN" -H 'Idempotency-Key: demo-1' \
  -H 'Content-Type: application/json' \
  -d '{"method":"json_schema","text":"Invoice A-1, Acme, 2026-12-01, 2 x Pen @ INR 10. Subtotal 20, tax 0, total 20"}'
```

Seed users (`pnpm db:seed`, stored in Postgres): `alice/alice123` (chat:read chat:write), `viewer/viewer123` (chat:read),
`admin/admin123` (chat:read chat:write admin).

## Classroom demos

**1. Blocking the event loop.** With `pnpm dev` running:

```bash
pnpm demo:block
# or by hand, in two terminals:
curl localhost:3000/pitfalls/block                 # terminal 1
curl -w '%{time_total}\n' localhost:3000/health    # terminal 2, immediately → takes seconds
# repeat with /pitfalls/ok                         # → health answers quickly
```

`/pitfalls/*` is only registered when `NODE_ENV` is not `production`.

**2. Client disconnect.** Start a stream with `curl -N ...` (cookbook #3) and press Ctrl-C, or press
**Stop** in `stream.html`. The server logs `client disconnected — aborted upstream after N tokens`.
The `AbortSignal` reaches the provider SDK, so the upstream HTTP request is cancelled and you stop
paying for tokens nobody reads.

## Tags

| Tag                | Contents                                                                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `w01d2-start`      | Scaffold, tooling, env schema, `GET /health`, mock provider, empty auth/chat modules. **Class starting point.**                                                   |
| `w01d2-auth`       | Users repository (`onModuleInit` seeding), `POST /auth/token` password grant, `JwtAuthGuard`                                                                      |
| `w01d2-scopes`     | Refresh rotation + reuse detection, `ScopesGuard` + `@RequireScopes`, `POST /chat` (mock)                                                                         |
| `w01d2-providers`  | OpenAI-compatible + Anthropic adapters, provider factory, upstream error mapping. Branch `lab-start` points here.                                                 |
| `w01d2-stream`     | `/chat/stream`: abort, backpressure, heartbeat, timeout; `stream.html`. **Lab solution.**                                                                         |
| `w01d2-final`      | Pitfalls demo, full README                                                                                                                                        |
| `w01d3-start`      | Day 3 env, `DbModule` / `RedisModule` that connect at boot. **Day 3 class starting point.**                                                                       |
| `w01d3-db`         | SQL migrator (advisory lock), Prisma client, users in Postgres + seed, conversations API, `llm_calls` log                                                         |
| `w01d3-redis`      | Refresh tokens in Redis, token-bucket rate limit, response cache, idempotency keys                                                                                |
| `w01d3-llm-client` | Resilient client (timeout, retries, jitter, Retry-After), pricing + cost, conversation streaming, `/admin/usage`. Branch `lab-d3-start` = this + `/extract` stub. |
| `w01d3-structured` | `/extract` three ways + validate + repair + business rules. **Day 3 lab solution.**                                                                               |
| `w01d3-final`      | Eval dataset + `pnpm eval:extract`, Bruno 07–12, full README                                                                                                      |

```bash
git checkout w01d2-start   # jump to any stage
```

## Assignment 1 checklist

- JWT-protected API with `/chat` and `/chat/stream`
- Conversation history in Postgres, multi-turn context sent to the LLM
- Redis rate limit of 20 requests/minute per user, plus a response cache
- Provider switchable by config across at least 2 providers (Gemini + one of Groq, OpenAI, Anthropic)
- `/extract` returning validated JSON
- Deployed publicly (Render, Railway or Fly.io) with a README and a cost-per-1k-requests estimate
