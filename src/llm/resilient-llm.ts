import { Logger } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import type {
  ChatParams,
  ChatResult,
  ExtractParams,
  ExtractResult,
  LlmProvider,
  StreamChunk,
} from './llm-provider.interface';
import { backoffMs, isRetryable, reasonOf } from './retry-policy';
import { UpstreamError } from './upstream.error';

export interface ResilienceOptions {
  timeoutMs: number; // per attempt
  maxRetries: number; // retries AFTER the first attempt
  retryBaseMs: number;
}

/**
 * ┌──────────────────────────── DECORATOR PATTERN ────────────────────────────┐
 * │ Same LlmProvider interface IN, same interface OUT — plus production       │
 * │ behaviour around ANY adapter: timeout, retries with backoff + jitter,     │
 * │ Retry-After, attempt counting. Controllers and services don't change.     │
 * │                                                                           │
 * │   ChatService → ResilientLlmProvider → OpenAiCompatibleProvider → HTTP    │
 * └───────────────────────────────────────────────────────────────────────────┘
 * The SDKs' own retries are OFF (maxRetries: 0) so retries happen in exactly
 * one place, where we can count and log them.
 */
export class ResilientLlmProvider implements LlmProvider {
  private readonly logger = new Logger('ResilientLlm');

  constructor(
    private readonly inner: LlmProvider,
    private readonly opts: ResilienceOptions,
  ) {}

  get name() {
    return this.inner.name;
  }
  get model() {
    return this.inner.model;
  }

  chat(params: ChatParams): Promise<ChatResult> {
    return this.withRetries(params.signal, (signal) => this.inner.chat({ ...params, signal }));
  }

  extract(params: ExtractParams): Promise<ExtractResult> {
    return this.withRetries(params.signal, (signal) => this.inner.extract({ ...params, signal }));
  }

  /** Request/response calls: try, and on a retryable failure back off and try again. */
  private async withRetries<T extends object>(
    caller: AbortSignal | undefined,
    call: (signal: AbortSignal) => Promise<T>,
  ): Promise<T & { attempts: number }> {
    for (let attempt = 0; ; attempt++) {
      const { signal, timedOut } = this.attemptSignal(caller);
      try {
        return { ...(await call(signal)), attempts: attempt + 1 };
      } catch (err) {
        await this.handleFailure(this.normalize(err, caller, timedOut), attempt, caller);
      }
    }
  }

  /**
   * STREAMING RULE: retry only if NO token has reached the client yet. After
   * the first token the client has already shown text; a retry would start
   * the answer again and the user would see it duplicated ("Hello Hel Hello").
   */
  async *stream(params: ChatParams): AsyncIterable<StreamChunk> {
    for (let attempt = 0; ; attempt++) {
      const { signal, timedOut } = this.attemptSignal(params.signal);
      let tokensSent = 0;
      try {
        for await (const chunk of this.inner.stream({ ...params, signal })) {
          if (chunk.type === 'token') tokensSent++;
          yield chunk.type === 'done' ? { ...chunk, attempts: attempt + 1 } : chunk;
        }
        // Some providers (our mock) simply STOP when the signal aborts.
        if (timedOut()) throw new UpstreamError('timeout', this.name);
        return;
      } catch (err) {
        const e = this.normalize(err, params.signal, timedOut);
        if (tokensSent > 0) throw withAttempts(e, attempt + 1); // never retry mid-answer
        await this.handleFailure(e, attempt, params.signal);
      }
    }
  }

  /**
   * TIMEOUT: our deadline OR the caller's abort (client disconnect), whichever
   * comes first. AbortSignal.any combines them; the result goes into the SDK.
   */
  private attemptSignal(caller?: AbortSignal) {
    const timeout = AbortSignal.timeout(this.opts.timeoutMs);
    const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
    return { signal, timedOut: () => timeout.aborted && !caller?.aborted };
  }

  /** An abort caused by OUR timeout becomes a proper 'timeout' UpstreamError. */
  private normalize(err: unknown, caller: AbortSignal | undefined, timedOut: () => boolean) {
    if (caller?.aborted) return err; // the caller gave up: pass through untouched
    if (timedOut() && !(err instanceof UpstreamError))
      return new UpstreamError('timeout', this.name);
    return err;
  }

  /** Throws if we should stop; otherwise waits the backoff and returns (→ next attempt). */
  private async handleFailure(err: unknown, attempt: number, caller?: AbortSignal) {
    if (!isRetryable(err) || attempt >= this.opts.maxRetries || caller?.aborted) {
      throw withAttempts(err, attempt + 1);
    }
    const delay = backoffMs(attempt, this.opts.retryBaseMs, err.retryAfter);
    this.logger.warn(
      `llm retry ${attempt + 1}/${this.opts.maxRetries} after ${delay}ms (${reasonOf(err)})`,
    );
    await sleep(delay, undefined, { signal: caller }); // a disconnect cancels the wait too
  }
}

function withAttempts(err: unknown, attempts: number): unknown {
  if (err instanceof UpstreamError) err.attempts = attempts;
  return err;
}
