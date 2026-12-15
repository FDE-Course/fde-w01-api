# fde-w01-api

Teaching codebase for **Week 1, Day 2** of the AI Forward Deployed Engineering course:
a NestJS API with OAuth2-style JWT auth, scopes, and a pluggable LLM layer with SSE streaming.

## Quick start

```bash
pnpm i
cp .env.example .env
pnpm dev            # runs on the offline mock LLM provider — no API key needed
curl localhost:3000/health
```

_More sections are added as the session progresses (see later tags)._
