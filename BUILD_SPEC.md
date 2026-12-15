# W01 Day 2 — Build Spec for Claude Code

> **How to use this file:** create an empty folder, put this file in it as `BUILD_SPEC.md`, run `claude` in that folder, and say:
> *"Read BUILD_SPEC.md and build the repo exactly as specified, phase by phase. Commit and tag at the end of each phase. Run the checks in each phase before moving on."*

---

## 0. Context (read first)

This repo is the teaching codebase for **Week 1, Day 2** of an AI Forward Deployed Engineering course for experienced engineers. The session is a 2-hour **crash build** (not a tutorial) covering:

1. Target architecture: client → API → LLM provider (Postgres + Redis come on Day 3)
2. Framework essentials: dependency injection, schema validation, async, lifecycle hooks
3. Live build: `POST /auth/token` (OAuth2 password grant → JWT access + refresh), a protected `POST /chat`, OAuth2 **scopes**
4. Lab: streaming `POST /chat/stream` with **Server-Sent Events**, tested with curl and a ~20-line HTML client
5. Must-cover pitfalls: token expiry + refresh rotation, **blocking the event loop** in async handlers, **backpressure** and **client disconnects** in streams

The instructor live-codes from tag `w01d2-start` and can jump to later tags if a demo breaks. Code must be **readable on a projector**: small files, explicit names, no clever abstractions, comments only where they teach something.

## 1. Stack (fixed — do not substitute)

| Concern | Choice | Why (teaching angle) |
| --- | --- | --- |
| Runtime | Node.js 22+ (24 LTS recommended), TypeScript `strict: true` | |
| Package manager | pnpm | |
| Framework | **NestJS 11** on the **Express** adapter | DI container, guards, lifecycle hooks map 1:1 to the FastAPI concepts in the syllabus |
| Validation | **Zod** (+ `nestjs-zod` for DTOs and a global `ZodValidationPipe`) | Same schemas are reused on Day 3 for LLM structured outputs |
| Config | `@nestjs/config` with a **Zod-validated env schema** — app must refuse to boot on bad env | |
| JWT | `jose` (not passport) | Students see the token logic, not a magic strategy |
| Password hashing | `bcryptjs` (async API only, except in the pitfall demo) | |
| LLM SDKs | `openai` (used for every OpenAI-compatible provider) and `@anthropic-ai/sdk` | |
| Tests | Vitest + Supertest (use `unplugin-swc` so Nest decorators work under Vitest) | |
| Lint / format | ESLint flat config (typescript-eslint), Prettier | |
| Git hooks | Husky + lint-staged: on pre-commit run `eslint --fix`, `prettier --write`, and `tsc --noEmit` | |
| API client | **Bruno** collection committed in `bruno/` (plain-text `.bru` files) | |

Do **not** add Postgres, Redis, Prisma, Docker or any database in this repo state. They arrive on Day 3. Users live in memory.

## 2. Final folder structure

```
fde-w01-api/
├── BUILD_SPEC.md
├── README.md
├── .env.example
├── package.json
├── tsconfig.json
├── tsconfig.build.json
├── vitest.config.ts
├── eslint.config.mjs
├── .prettierrc
├── .husky/pre-commit
├── public/
│   └── stream.html              # ~20-line SSE client (fetch + ReadableStream)
├── bruno/
│   ├── bruno.json
│   ├── environments/local.bru
│   ├── 01-health.bru
│   ├── 02-token.bru             # post-response script saves access_token + refresh_token to env vars
│   ├── 03-refresh.bru
│   ├── 04-chat.bru
│   ├── 05-chat-no-scope.bru     # logs in as viewer, expects 403
│   └── 06-chat-stream.bru
├── src/
│   ├── main.ts                  # bootstrap, global pipe, shutdown hooks, static /public
│   ├── app.module.ts
│   ├── config/
│   │   └── env.schema.ts        # Zod schema for process.env
│   ├── health/
│   │   └── health.controller.ts # GET /health → { status, uptimeSec, provider }
│   ├── auth/
│   │   ├── auth.module.ts
│   │   ├── auth.controller.ts   # POST /auth/token (password + refresh_token grants)
│   │   ├── auth.service.ts
│   │   ├── token.service.ts     # sign/verify with jose; refresh rotation
│   │   ├── users.repository.ts  # in-memory users seeded at onModuleInit
│   │   ├── jwt-auth.guard.ts
│   │   ├── scopes.guard.ts
│   │   ├── scopes.decorator.ts  # @RequireScopes('chat:write')
│   │   ├── current-user.decorator.ts
│   │   └── dto/token-request.dto.ts
│   ├── chat/
│   │   ├── chat.module.ts
│   │   ├── chat.controller.ts   # POST /chat, POST /chat/stream
│   │   ├── chat.service.ts
│   │   ├── sse.ts               # writeSseEvent() helper with backpressure handling
│   │   └── dto/chat-request.dto.ts
│   ├── llm/
│   │   ├── llm.module.ts        # factory provider chooses implementation from env
│   │   ├── llm-provider.interface.ts
│   │   ├── openai-compatible.provider.ts  # OpenAI, Groq, Gemini, OpenRouter via baseURL
│   │   ├── anthropic.provider.ts
│   │   └── mock.provider.ts     # offline fallback, streams a canned answer word by word
│   └── pitfalls/
│       └── pitfalls.controller.ts  # GET /pitfalls/block, GET /pitfalls/ok (event-loop demo)
└── test/
    ├── auth.e2e.spec.ts
    ├── chat.e2e.spec.ts
    └── stream.e2e.spec.ts
```

## 3. Environment (`.env.example`)

```dotenv
PORT=3000
NODE_ENV=development

# JWT
JWT_SECRET=change-me-to-32+-random-chars-change-me
JWT_ISSUER=fde-course
JWT_AUDIENCE=fde-chat-api
ACCESS_TOKEN_TTL_SEC=900          # 15 min
REFRESH_TOKEN_TTL_SEC=604800      # 7 days

# LLM — PROVIDER is one of: openai | groq | gemini | openrouter | anthropic | mock
LLM_PROVIDER=mock
LLM_MODEL=
LLM_API_KEY=
LLM_TIMEOUT_MS=30000

# Base URLs used when LLM_PROVIDER is an OpenAI-compatible provider (override only if needed)
# openai      → https://api.openai.com/v1
# groq        → https://api.groq.com/openai/v1
# gemini      → https://generativelanguage.googleapis.com/v1beta/openai/
# openrouter  → https://openrouter.ai/api/v1
LLM_BASE_URL=
```

Rules:

- `env.schema.ts` validates all of the above with Zod. `JWT_SECRET` min length 32. When `LLM_PROVIDER` is not `mock`, `LLM_API_KEY` and `LLM_MODEL` are required (use `superRefine`). On failure, print which keys are wrong and exit with code 1.
- Default base URLs live in a `const PROVIDER_BASE_URLS` map in `llm.module.ts`; `LLM_BASE_URL` overrides.
- README lists suggested models but the code never hardcodes a model name: Groq `openai/gpt-oss-120b`; OpenRouter any model ID ending in `:free`; Gemini — pick a current Flash model from Google AI Studio; Anthropic `claude-haiku-5-5`; OpenAI a small current model.

## 4. Seed users (in memory, hashed at `onModuleInit`)

| username | password | scopes |
| --- | --- | --- |
| `alice` | `alice123` | `chat:read chat:write` |
| `viewer` | `viewer123` | `chat:read` |
| `admin` | `admin123` | `chat:read chat:write admin` |

`UsersRepository` implements `OnModuleInit` and hashes the passwords with `await bcrypt.hash(pw, 10)` — this is the **lifecycle hook** teaching moment. Log `Seeded 3 users` once.

## 5. API contract

### `POST /auth/token` — OAuth2 token endpoint (RFC 6749 shape)

Accept **`application/x-www-form-urlencoded`** (the real OAuth2 shape) **and** JSON. Body is a Zod discriminated union on `grant_type`:

- `grant_type=password` + `username` + `password` + optional `scope` (space-separated; must be a subset of the user's scopes — if omitted, grant all of the user's scopes)
- `grant_type=refresh_token` + `refresh_token`

Success `200`:

```json
{
  "access_token": "<jwt>",
  "token_type": "Bearer",
  "expires_in": 900,
  "refresh_token": "<opaque or jwt>",
  "scope": "chat:read chat:write"
}
```

Errors use OAuth2 error bodies with status `400` or `401`: `{ "error": "invalid_grant" | "invalid_request" | "invalid_scope" | "unsupported_grant_type", "error_description": "..." }`.

Token rules (`token.service.ts`):

- Access token: HS256 JWT via `jose`, claims `sub`, `scope`, `iss`, `aud`, `iat`, `exp`, `jti`. TTL from env.
- Refresh token: JWT with `typ: "refresh"`, its own `jti` and a `family` id. Store `jti → { userId, family, used:false }` in an in-memory `Map`.
- **Rotation:** each refresh issues a new pair and marks the old `jti` used.
- **Reuse detection:** if a refresh token whose `jti` is already marked used comes in, revoke the whole `family` and return `401 invalid_grant`. Add a comment explaining this is the stolen-token defence.
- Verification checks signature, `iss`, `aud`, `exp`, and rejects a refresh token used as an access token (and vice versa).

### `JwtAuthGuard`

Reads `Authorization: Bearer <token>`. On missing/invalid/expired, respond `401` with header `WWW-Authenticate: Bearer error="invalid_token", error_description="..."`. Attaches `{ id, username, scopes }` to `req.user`.

### `ScopesGuard` + `@RequireScopes(...scopes)`

Uses `Reflector`. If the user lacks a required scope, respond `403` with `WWW-Authenticate: Bearer error="insufficient_scope", scope="chat:write"`.

### `POST /chat` — requires `chat:write`

Request (Zod):

```json
{
  "messages": [{ "role": "user", "content": "Hello" }],
  "temperature": 0.7,
  "maxTokens": 512
}
```

- `messages`: 1–50 items; `role` ∈ `system | user | assistant`; `content` 1–8000 chars.
- `temperature` 0–2, default 0.7. `maxTokens` 1–4096, default 512.

Response `200`:

```json
{
  "id": "chat_<ulid>",
  "provider": "groq",
  "model": "openai/gpt-oss-120b",
  "content": "Hi! ...",
  "usage": { "inputTokens": 12, "outputTokens": 40 },
  "latencyMs": 812
}
```

Map provider errors: timeout → `504`, provider 429 → `429` with `Retry-After` passed through if present, other provider errors → `502` with `{ "error": "upstream_error", "provider": "..." }`. Never leak the API key or raw upstream body.

### `POST /chat/stream` — requires `chat:write`, Server-Sent Events

Same request body as `/chat`. Implement with the **raw Express `Response`** (`@Res()`), **not** Nest's `@Sse()` decorator, and put a comment explaining why: `@Sse()` only supports `GET`, and the browser's `EventSource` cannot send a POST body or an `Authorization` header — so real chat UIs stream over `fetch` + `ReadableStream`.

Headers: `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`. Call `res.flushHeaders()`.

Event protocol (one JSON object per `data:` line):

```
event: start
data: {"id":"chat_01J...","provider":"groq","model":"..."}

event: token
data: {"text":"Hel"}

event: token
data: {"text":"lo"}

event: done
data: {"usage":{"inputTokens":12,"outputTokens":40},"latencyMs":1290}
```

On an error mid-stream send `event: error` with `{ "error": "upstream_error" }` and end the response.

**Must implement and comment clearly (these are the teaching points):**

1. **Client disconnect:** create an `AbortController`; on `req.on('close')` (when the response has not finished) call `abort()` and pass the signal into the LLM provider so the upstream request is cancelled and we stop paying for tokens. Log `client disconnected — aborted upstream after N tokens`.
2. **Backpressure:** `sse.ts` exports `async function writeSseEvent(res, event, data)` which calls `res.write(...)`; if it returns `false`, `await once(res, 'drain')` before continuing. Comment: why ignoring `write()`'s return value lets memory grow when the client is slow.
3. **Heartbeat:** every 15 s write an SSE comment line `: ping\n\n` so proxies don't close idle connections; clear the interval in a `finally`.
4. **Timeout:** abort upstream after `LLM_TIMEOUT_MS`.

### `GET /health` — public

`{ "status": "ok", "uptimeSec": 12, "provider": "groq" }`

### Pitfalls demo — public, `development` only (do not register the controller when `NODE_ENV=production`)

- `GET /pitfalls/block` — runs `bcrypt.hashSync('x', 14)` in a loop 3 times (≈1–3 s of CPU on the main thread). Comment: *"async function, but the work is synchronous — every other request waits."*
- `GET /pitfalls/ok` — same work with `await bcrypt.hash('x', 14)`.
- README includes the classroom demo: in one terminal run `curl localhost:3000/pitfalls/block`, immediately in another run `curl -w '%{time_total}\n' localhost:3000/health` and show health takes seconds; repeat with `/pitfalls/ok`. Also add a `scripts/blocking-demo.sh` that does exactly this and prints both timings.

## 6. LLM provider layer

`llm-provider.interface.ts`:

```ts
export type ChatRole = 'system' | 'user' | 'assistant';
export interface ChatMessage { role: ChatRole; content: string }

export interface ChatParams {
  messages: ChatMessage[];
  temperature: number;
  maxTokens: number;
  signal?: AbortSignal;
}

export interface ChatResult {
  content: string;
  usage: { inputTokens: number; outputTokens: number };
}

export type StreamChunk =
  | { type: 'token'; text: string }
  | { type: 'done'; usage: { inputTokens: number; outputTokens: number } };

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  chat(params: ChatParams): Promise<ChatResult>;
  stream(params: ChatParams): AsyncIterable<StreamChunk>;
}

export const LLM_PROVIDER = Symbol('LLM_PROVIDER');
```

Implementations:

- **`OpenAiCompatibleProvider`** — one class used for `openai`, `groq`, `gemini`, `openrouter`. Constructs `new OpenAI({ apiKey, baseURL, timeout, maxRetries: 2 })`. `stream()` uses `chat.completions.create({ stream: true, stream_options: { include_usage: true } })`, passes `{ signal }` in request options, and yields token chunks; if usage is missing at the end (some compatible providers omit it), fall back to `outputTokens = number of token chunks` and add a `// approximate` comment. For OpenRouter add headers `HTTP-Referer` and `X-Title: FDE Course`.
- **`AnthropicProvider`** — uses `@anthropic-ai/sdk`. Pull any `system` messages out of `messages` into the top-level `system` field (comment: Anthropic takes system separately). `stream()` uses `client.messages.stream(...)` and yields `text` deltas; read final usage from the final message.
- **`MockProvider`** — no network. `chat()` returns `"This is a mock answer to: <last user message>"`. `stream()` yields the same answer word by word with a 60 ms delay and respects `signal` (stop when aborted). This is the default so the repo runs with no API key and is the instructor's fallback if Wi-Fi fails.

`llm.module.ts` registers `{ provide: LLM_PROVIDER, useFactory: (config) => ..., inject: [ConfigService] }` — this factory is the **DI teaching moment** (swap provider by env with zero code changes in `ChatService`).

## 7. `public/stream.html` (keep it ≤ 25 lines of JS+HTML, readable on a projector)

- Inputs: a token textbox and a prompt textbox, a Send button, an output `<pre>`.
- On Send: `fetch('/chat/stream', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body })`, read `res.body.getReader()`, decode with `TextDecoder`, split on `\n\n`, parse `event:` / `data:` lines, append `token` text to the `<pre>`.
- A Stop button that calls `controller.abort()` — used in class to show the server-side "client disconnected" log.

Serve `public/` statically from `main.ts` (`app.useStaticAssets` with the Express adapter).

## 8. `main.ts` requirements

- `app.enableShutdownHooks()` (comment: lifecycle `onModuleDestroy` / `beforeApplicationShutdown` runs on SIGTERM — matters on Day 3 for closing DB pools).
- Global `ZodValidationPipe`. Validation errors return `400` with `{ error: "validation_error", issues: [...] }`.
- `app.use(express.urlencoded({ extended: false }))` so the OAuth2 form body works.
- Enable CORS for `http://localhost:*`.
- Log one line on boot: `API on http://localhost:3000 — LLM provider: groq (openai/gpt-oss-120b)`.

## 9. Tests (must pass at the final tag)

`test/auth.e2e.spec.ts`

- password grant (form-encoded) returns access + refresh, `token_type` Bearer
- wrong password → 401 `invalid_grant`
- requesting a scope the user doesn't have → 400 `invalid_scope`
- refresh grant returns a new pair; the old refresh token used again → 401 and the new one from the same family is now also rejected (reuse detection)
- expired access token → 401 with `WWW-Authenticate` header (use a short TTL via env override or fake timers)

`test/chat.e2e.spec.ts` (mock provider)

- no token → 401; `viewer` token → 403 `insufficient_scope`; `alice` → 200 with `content` and `usage`
- invalid body (empty messages, temperature 5) → 400 `validation_error`

`test/stream.e2e.spec.ts` (mock provider)

- response has `text/event-stream`, first event `start`, ≥1 `token`, last `done`
- aborting the client request mid-stream causes the mock provider's signal to be aborted (spy on it)

## 10. Phases, commits and tags

Build in this order. After each phase: run `pnpm lint && pnpm typecheck && pnpm test` (tests that belong to later phases may be absent), commit with a conventional-commit message, and create the annotated tag. The instructor checks out these tags in class.

| Phase | Tag | Contents |
| --- | --- | --- |
| 1 | `w01d2-start` | Scaffold, tooling, env schema, `GET /health`, mock LLM provider + interface, empty auth and chat modules, Bruno `01-health`, README skeleton. **This is the class starting point.** |
| 2 | `w01d2-auth` | Users repository with `onModuleInit` seeding, `POST /auth/token` (password grant), `JwtAuthGuard`, auth tests 1–3, Bruno `02-token` |
| 3 | `w01d2-scopes` | Refresh grant with rotation + reuse detection, `ScopesGuard` + decorator, `POST /chat` on the mock provider, remaining auth tests, chat tests, Bruno `03`–`05` |
| 4 | `w01d2-providers` | `OpenAiCompatibleProvider`, `AnthropicProvider`, provider factory, upstream error mapping |
| 5 | `w01d2-stream` | `/chat/stream` with abort, backpressure, heartbeat, timeout; `public/stream.html`; stream tests; Bruno `06` — **lab solution** |
| 6 | `w01d2-final` | Pitfalls controller + `scripts/blocking-demo.sh`, README complete, all checks green |

Also create a branch `lab-start` from `w01d2-providers` (students start the lab here) and keep `main` pointing at `w01d2-final`.

## 11. `package.json` scripts

`dev` (watch), `build`, `start`, `lint`, `format`, `typecheck` (`tsc --noEmit`), `test`, `test:watch`, `demo:block` (runs the blocking script), `prepare` (husky).

## 12. README sections

1. What this is (2 lines)
2. Quick start: `pnpm i`, `cp .env.example .env`, `pnpm dev` (runs on the mock provider with no key)
3. Switching to a real LLM — a table of the providers in §3 with where to get a key and the env values
4. curl cookbook: get a token (form-encoded), call `/chat`, stream with `curl -N`, refresh, try the viewer for a 403
5. Classroom demos: event-loop blocking, client disconnect (start a stream, Ctrl-C curl, watch the server log)
6. Tags table from §10
7. What comes on Day 3: Postgres, Redis rate limiting, structured outputs with the same Zod schemas

## 13. Acceptance checklist (Claude Code: verify every item before finishing)

- [ ] `pnpm i && pnpm dev` works with no `.env` changes beyond copying the example (mock provider)
- [ ] All tests pass; `pnpm lint` and `pnpm typecheck` are clean
- [ ] `curl -N` against `/chat/stream` prints tokens progressively, not all at once
- [ ] Pressing Stop in `stream.html` logs the abort on the server
- [ ] `scripts/blocking-demo.sh` shows a visibly slower `/health` during `/pitfalls/block` than during `/pitfalls/ok`
- [ ] Every tag in §10 exists and builds on its own (`git checkout <tag> && pnpm i && pnpm build`)
- [ ] No API keys, `.env`, or `node_modules` committed
- [ ] No file in `src/` is longer than ~150 lines
