import { UpstreamError } from './upstream.error';

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_DELAY_MS = 20_000; // the "cap" in min(cap, base * 2^attempt)

/**
 * WHICH failures deserve another try?
 *  ✅ 429 (slow down), 500/502/503/504 (provider hiccup), network errors.
 *  ❌ 400/401/403/404 and validation errors: the SAME request will fail the
 *     same way again — retrying only burns time and quota.
 *  ❌ our own timeout: the user has already waited LLM_TIMEOUT_MS; retrying
 *     would multiply that wait (worst case = attempts × timeout).
 */
export function isRetryable(err: unknown): err is UpstreamError {
  if (!(err instanceof UpstreamError)) return false;
  if (err.network) return true;
  return err.status !== undefined && RETRYABLE_STATUS.has(err.status);
}

/**
 * EXPONENTIAL BACKOFF WITH FULL JITTER (see the AWS Architecture Blog post
 * "Exponential Backoff And Jitter").
 *
 *   ceiling = min(cap, base * 2^attempt)   → 500, 1000, 2000, 4000 ms ...
 *   delay   = random(0, ceiling)           ← the jitter
 *
 * Why jitter? If 1,000 clients all hit a 429 at the same second and all wait
 * exactly 1 s, they all come back at the same second — a "thundering herd"
 * that triggers the next 429. Random delays spread them out.
 *
 * A provider's `Retry-After` is a promise of when it will accept us again,
 * so we never retry sooner than that.
 */
export function backoffMs(
  attempt: number, // 0 for the first retry
  baseMs: number,
  retryAfterHeader?: string,
  random: () => number = Math.random,
): number {
  const ceiling = Math.min(MAX_DELAY_MS, baseMs * 2 ** attempt);
  const jittered = Math.round(random() * ceiling);
  const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
  return Math.max(jittered, retryAfterMs ?? 0);
}

/** `Retry-After` is either delta-seconds ("2") or an HTTP date. */
export function parseRetryAfterMs(header?: string, now = Date.now()): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/** Short label for logs: "429", "503", "network". */
export function reasonOf(err: UpstreamError): string {
  return err.network ? 'network' : String(err.status ?? err.kind);
}
