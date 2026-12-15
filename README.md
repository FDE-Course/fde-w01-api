# fde-w01-api

Teaching codebase for **Week 1, Day 2** of the AI Forward Deployed Engineering course.
A NestJS API with OAuth2-style JWT auth + scopes, a pluggable LLM layer, and SSE streaming.

```
client ──HTTP──▶ NestJS API ──▶ LlmProvider (adapter) ──▶ OpenAI / Groq / Gemini / OpenRouter / Anthropic / mock
                   │  guards: JwtAuthGuard → ScopesGuard
                   │  pipe:   Zod validation
                   └─ (Day 3: Postgres + Redis)
```

## Quick start

```bash
pnpm i
cp .env.example .env
pnpm dev            # runs on the offline mock LLM provider — no API key needed
```

Then open <http://localhost:3000/health>, or the streaming demo page at <http://localhost:3000/stream.html>.

Checks: `pnpm lint && pnpm typecheck && pnpm test`. The API client collection is in `bruno/` (open it in Bruno and pick the `local` environment).

## Switching to a real LLM

Change three lines in `.env` (`LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`) and restart. **No code changes.**
The factory in `src/llm/llm.module.ts` picks the adapter.

| `LLM_PROVIDER` | Get a key                         | Suggested `LLM_MODEL`                | Adapter                         |
| -------------- | --------------------------------- | ------------------------------------ | ------------------------------- |
| `groq`         | console.groq.com → API Keys       | `openai/gpt-oss-120b`                | OpenAiCompatibleProvider        |
| `openrouter`   | openrouter.ai → Keys              | any model ID ending in `:free`       | OpenAiCompatibleProvider        |
| `gemini`       | aistudio.google.com → Get API key | a current Flash model from AI Studio | OpenAiCompatibleProvider        |
| `openai`       | platform.openai.com → API keys    | a small current model                | OpenAiCompatibleProvider        |
| `anthropic`    | platform.claude.com → API keys    | `claude-haiku-5-5`                   | AnthropicProvider               |
| `mock`         | —                                 | —                                    | MockProvider (default, offline) |

`LLM_BASE_URL` overrides the default base URL (e.g. a local Ollama or vLLM server speaking the OpenAI API).

### Design patterns in the LLM layer: Adapter **and** Factory

- **Adapter**: each provider class wraps one vendor SDK and exposes the same `LlmProvider` interface
  (`chat()` + `stream()`). Vendor quirks live inside the adapter: Anthropic's separate `system` field,
  OpenAI's `max_completion_tokens`, and SDK error classes translated into our `UpstreamError`.
- **Factory**: the Nest `useFactory` provider reads the env and builds exactly one adapter.
- Together they give **Strategy via DI**: `ChatService` depends only on the interface, so the
  implementation is chosen by config.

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

Seed users (in memory): `alice/alice123` (chat:read chat:write), `viewer/viewer123` (chat:read),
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

| Tag               | Contents                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- |
| `w01d2-start`     | Scaffold, tooling, env schema, `GET /health`, mock provider, empty auth/chat modules. **Class starting point.**   |
| `w01d2-auth`      | Users repository (`onModuleInit` seeding), `POST /auth/token` password grant, `JwtAuthGuard`                      |
| `w01d2-scopes`    | Refresh rotation + reuse detection, `ScopesGuard` + `@RequireScopes`, `POST /chat` (mock)                         |
| `w01d2-providers` | OpenAI-compatible + Anthropic adapters, provider factory, upstream error mapping. Branch `lab-start` points here. |
| `w01d2-stream`    | `/chat/stream`: abort, backpressure, heartbeat, timeout; `stream.html`. **Lab solution.**                         |
| `w01d2-final`     | Pitfalls demo, full README                                                                                        |

```bash
git checkout w01d2-start   # jump to any stage
```

## Coming on Day 3

- **Postgres** for users and refresh tokens (the shutdown hooks will close the pool)
- **Redis** for rate limiting and the refresh-token store (with TTLs)
- **Structured outputs**: the same Zod schemas validate what the LLM returns
