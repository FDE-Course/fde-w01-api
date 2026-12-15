import { Controller, Get } from '@nestjs/common';
import bcrypt from 'bcryptjs';

const ROUNDS = 14; // 2^14 bcrypt rounds ≈ 0.5–1 s of CPU each in pure JS
const REPEAT = 3;

/**
 * PITFALL DEMO — blocking the event loop.
 *
 * Node runs all your JavaScript on ONE thread (the event loop). While a
 * function computes synchronously, NOTHING else runs: no other request, no
 * timer, not even /health. `async` does not change that!
 *
 * Try it (or run `pnpm demo:block`):
 *   terminal 1: curl localhost:3000/pitfalls/block
 *   terminal 2: curl -w '%{time_total}\n' localhost:3000/health   → seconds!
 * then repeat with /pitfalls/ok                                     → milliseconds.
 *
 * Registered only outside production (see app.module.ts).
 */
@Controller('pitfalls')
export class PitfallsController {
  @Get('block')
  async block() {
    const started = Date.now();
    for (let i = 0; i < REPEAT; i++) {
      // ❌ async function, but the work is synchronous — every other request waits.
      bcrypt.hashSync('x', ROUNDS);
    }
    return { endpoint: 'block', ms: Date.now() - started };
  }

  @Get('ok')
  async ok() {
    const started = Date.now();
    for (let i = 0; i < REPEAT; i++) {
      // ✅ the async API splits the work into small slices and yields to the
      // event loop between them, so other requests are served in the gaps.
      // (Total time is similar or a bit longer — but nobody else is starved.)
      // For heavy CPU work in general: worker_threads or a separate service.
      await bcrypt.hash('x', ROUNDS);
    }
    return { endpoint: 'ok', ms: Date.now() - started };
  }
}
