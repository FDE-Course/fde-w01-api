# AGENTS.md

Instructions for AI coding agents (Claude Code, Codex, Cursor, Copilot, …) working in this repo.
Humans: start with `README.md`. The original requirements live in `BUILD_SPEC.md`.

---

## 1. What this repo is

`fde-w01-api` is a **teaching codebase** for Week 1 / Day 2 of an AI Forward Deployed Engineering
course. It is a small but production-shaped HTTP API that:

1. issues OAuth2-style JWTs (password + refresh_token grants, rotation, reuse detection),
2. protects routes with **authentication** (JWT guard → 401) and **authorization** (scopes guard → 403),
3. calls an LLM through a **provider-agnostic adapter layer** (OpenAI, Groq, Gemini, OpenRouter,
   Anthropic, or an offline mock),
4. streams tokens to the client over **SSE on POST**, with backpressure, heartbeat, timeout and
   client-disconnect → upstream abort.

It is used live in class. **Readability and teaching comments matter as much as correctness.**
There is no database, no Docker, no frontend framework. State (users, refresh tokens) is in memory
and is lost on restart: that is on purpose.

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

This is **not** FastAPI/Python. FastAPI is only used in class as a conceptual comparison.

## 3. Commands

```bash
pnpm install
cp .env.example .env        # LLM_PROVIDER=mock works with no key
pnpm dev                    # nest start --watch → http://localhost:3000
pnpm build && pnpm start    # compiled run (dist/main.js)
pnpm test                   # vitest run (e2e, uses the mock provider)
pnpm test:watch
pnpm lint                   # eslint .
pnpm typecheck              # tsc --noEmit
pnpm format                 # prettier --write .
pnpm demo:block             # event-loop blocking demo (needs the server running)
```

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
  health/health.controller.ts  GET /health → {status, uptimeSec, provider}
  llm/
    llm-provider.interface.ts  LlmProvider contract + LLM_PROVIDER Symbol DI token
    mock.provider.ts           offline provider, abortable sleep between tokens
    openai-compatible.provider.ts  ADAPTER for openai|groq|gemini|openrouter (one class, baseURL differs)
    anthropic.provider.ts      ADAPTER for Anthropic (system → top-level field, no temperature)
    upstream.error.ts          UpstreamError + toUpstreamError() (SDK errors → timeout|rate_limited|upstream_error)
    llm.module.ts              FACTORY: createLlmProvider(config) + @Global useFactory provider
  auth/
    users.repository.ts        seeds 3 users in onModuleInit (bcrypt.hash)
    token.service.ts           sign/verify, refresh rotation, family revocation on reuse
    auth.service.ts            password grant (dummy-hash timing defence), refresh grant
    auth.controller.ts         POST /auth/token (form or JSON), RFC 6749 shapes, Cache-Control: no-store
    dto/token-request.dto.ts   discriminated union on grant_type
    jwt-auth.guard.ts          Bearer → 401 + WWW-Authenticate
    scopes.guard.ts / scopes.decorator.ts   @RequireScopes → 403 insufficient_scope
    current-user.decorator.ts, auth-user.ts, oauth-error.ts, auth.module.ts
  chat/
    chat.controller.ts         POST /chat, POST /chat/stream (raw Express @Res for SSE)
    chat.service.ts            chat() and stream() → {meta, chunks}
    sse.ts                     formatSseEvent, writeSseEvent (drain backpressure), startSse
    upstream-error.filter.ts   UpstreamError → 504 / 429 + Retry-After / 502
    dto/chat-request.dto.ts
  pitfalls/pitfalls.controller.ts  GET /pitfalls/block (hashSync) vs /pitfalls/ok (await hash)
test/
  setup-env.ts               forces NODE_ENV=test, mock provider, test JWT secret
  helpers.ts                 createTestApp(override?), login(app, user, pass)
  auth.e2e.spec.ts | chat.e2e.spec.ts | stream.e2e.spec.ts
public/stream.html           tiny browser demo: login + streamed chat + Stop button
bruno/                       requests 01-health … 06-chat-stream, env "local"
scripts/blocking-demo.sh     times /health while a blocking/non-blocking endpoint runs
BUILD_SPEC.md                the original spec (prettier-ignored — never reformat)
```

Keep each source file small (largest today is `token.service.ts`, ~140 lines).

## 5. HTTP API

| Method | Path           | Auth                    | Notes                                                                                                                                                                                                   |
| ------ | -------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`      | none                    | `{status, uptimeSec, provider}`                                                                                                                                                                         |
| POST   | `/auth/token`  | none                    | `grant_type=password` (username, password, scope?) or `grant_type=refresh_token` (refresh_token). Form-encoded or JSON. Returns `{access_token, token_type:'Bearer', expires_in, refresh_token, scope}` |
| POST   | `/chat`        | Bearer + `chat:write`   | Body `{messages:[{role,content}], maxTokens?, temperature?}` → `{id:'chat_<ulid>', provider, model, content, usage, latencyMs}`                                                                         |
| POST   | `/chat/stream` | Bearer + `chat:write`   | SSE: `event: start` → many `event: token` → `event: done` (or `event: error`). `: ping` every 15 s                                                                                                      |
| GET    | `/pitfalls/*`  | none, **non-prod only** | event-loop blocking demo; 404 when `NODE_ENV=production`                                                                                                                                                |
| GET    | `/stream.html` | none                    | static demo page from `public/`                                                                                                                                                                         |

### Seeded users (in memory, demo only)

| Username | Password  | Scopes                       |
| -------- | --------- | ---------------------------- |
| alice    | alice123  | `chat:read chat:write`       |
| viewer   | viewer123 | `chat:read` (→ 403 on chat)  |
| admin    | admin123  | `chat:read chat:write admin` |

(Check `src/auth/users.repository.ts` for the source of truth.)

### Error contract — keep these shapes stable, tests and Bruno depend on them

| Situation                     | Status | Body / headers                                                                 |
| ----------------------------- | ------ | ------------------------------------------------------------------------------ |
| Bad request body              | 400    | `{error:'validation_error', issues:[…]}`                                       |
| Bad grant / wrong password    | 401    | `{error:'invalid_grant', error_description}`                                   |
| Unknown grant_type            | 400    | `{error:'unsupported_grant_type'}`                                             |
| Scope user doesn't have       | 400    | `{error:'invalid_scope'}`                                                      |
| Missing / bad / expired token | 401    | `WWW-Authenticate: Bearer error="invalid_token", error_description="…"`        |
| Missing scope                 | 403    | `{error:'insufficient_scope'}` + `WWW-Authenticate … scope="…"`                |
| LLM timeout                   | 504    | `{error:'upstream_timeout', provider}`                                         |
| LLM rate-limited              | 429    | `{error:'rate_limited', provider}` + `Retry-After`                             |
| Any other LLM failure         | 502    | `{error:'upstream_error', provider}` — never leak upstream body or the API key |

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
- Current count: 11 tests (auth 5, chat 4, stream 2). Add a test with every behaviour change.

## 9. Git workflow & tags (the class depends on these)

| Tag               | Contains                                                          |
| ----------------- | ----------------------------------------------------------------- |
| `w01d2-start`     | skeleton, env validation, /health                                 |
| `w01d2-auth`      | token endpoint, JWT guard                                         |
| `w01d2-scopes`    | scopes guard, /chat with mock                                     |
| `w01d2-providers` | real provider adapters + factory (branch `lab-start` points here) |
| `w01d2-stream`    | SSE streaming + disconnect abort                                  |
| `w01d2-final`     | pitfalls demo, README, Bruno, stream.html fixes (`main` HEAD)     |

- Every tag must build and pass its tests from a clean clone.
- Don't rewrite history below `w01d2-final` or move tags without being asked (students check them out).
- Conventional commits (`feat(chat): …`, `fix(demo): …`). Don't commit `.env`, `dist/`, `node_modules/`.
- Don't push unless asked.

## 10. Safety rules for agents

- `.env` holds a real API key: never print it, `cat` it, commit it or paste it anywhere.
  To check it, print only whether a key is set.
- Don't expose the local server publicly (ngrok/cloudflared) without explicit approval — seeded
  passwords are public in this file and the LLM key's quota would be open to anyone.
- Don't kill dev servers you didn't start.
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

## 12. Out of scope (coming Day 3+) — don't add unless asked

Database/persistence, Docker, rate limiting, RAG/tools, user registration, a real frontend.
