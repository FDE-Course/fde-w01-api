import { Logger } from '@nestjs/common';
import type {
  ChatParams,
  ChatResult,
  ExtractParams,
  ExtractResult,
  LlmProvider,
  ModelRef,
  StreamChunk,
} from './llm-provider.interface';
import { isRetryable, reasonOf } from './retry-policy';
import { UpstreamError } from './upstream.error';

const logger = new Logger('FallbackLlm');
export const logFallback = (reason: string) => logger.warn(`llm fallback used: ${reason}`);
export const refOf = (llm: LlmProvider): ModelRef => ({ provider: llm.name, model: llm.model });

/**
 * Is another provider likely to do better?
 *  ✅ timeout, 429, 5xx, network: the primary is slow or down (its retries are used up).
 *  ❌ 400/401/403: OUR request or key is wrong. A fallback would hide that bug, at a cost.
 *  ❌ the caller hung up: that is not an UpstreamError, so nobody is waiting for an answer.
 */
export function shouldFallBack(err: unknown): err is UpstreamError {
  return isRetryable(err) || (err instanceof UpstreamError && err.kind === 'timeout');
}

/**
 * FALLBACK MODEL: same LlmProvider interface again (DECORATOR, like ResilientLlmProvider).
 *
 *   service → FallbackLlmProvider ─┬→ primary  (with its own timeout + retries)
 *                                  └→ fallback (only after the primary gave up)
 *
 * Built only when LLM_FALLBACK_PROVIDER is set. The other reason to fall back,
 * "still invalid after the repair", needs the schema, so ExtractCalls handles it.
 */
export class FallbackLlmProvider implements LlmProvider {
  constructor(
    private readonly primary: LlmProvider,
    private readonly fallback: LlmProvider,
  ) {}

  get name() {
    return this.primary.name;
  }
  get model() {
    return this.primary.model;
  }

  chat(params: ChatParams): Promise<ChatResult> {
    return this.run((llm) => llm.chat(params));
  }

  extract(params: ExtractParams): Promise<ExtractResult> {
    // `model` names a model of the PRIMARY provider; the fallback uses its own.
    return this.run((llm) =>
      llm.extract(llm === this.primary ? params : { ...params, model: undefined }),
    );
  }

  private async run<T extends object>(
    call: (llm: LlmProvider) => Promise<T>,
  ): Promise<T & { fallback?: ModelRef }> {
    try {
      return await call(this.primary);
    } catch (err) {
      if (!shouldFallBack(err)) throw err;
      logFallback(reasonOf(err));
      try {
        return { ...(await call(this.fallback)), fallback: refOf(this.fallback) };
      } catch (second) {
        logger.warn(`llm fallback failed too: ${(second as Error).message}`);
        throw err; // report the original problem
      }
    }
  }

  /** Only before the first token: afterwards the user would read two different answers. */
  async *stream(params: ChatParams): AsyncIterable<StreamChunk> {
    let started = false;
    try {
      for await (const chunk of this.primary.stream(params)) {
        started = true;
        yield chunk;
      }
      return;
    } catch (err) {
      if (started || !shouldFallBack(err)) throw err;
      logFallback(reasonOf(err));
    }
    for await (const chunk of this.fallback.stream(params)) {
      yield chunk.type === 'done' ? { ...chunk, fallback: refOf(this.fallback) } : chunk;
    }
  }
}
