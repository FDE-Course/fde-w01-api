import { Inject, Injectable } from '@nestjs/common';
import { LlmCallLog } from '../llm-calls/llm-call-log';
import type { StreamOutcome } from './sse-stream';
import { LlmCache } from '../llm/llm-cache';
import { computeCostUsd } from '../llm/pricing';
import { UpstreamError } from '../llm/upstream.error';
import { LLM_PROVIDER, type ChatMessage, type LlmProvider } from '../llm/llm-provider.interface';

export interface CompletionInput {
  messages: ChatMessage[];
  temperature: number;
  maxTokens: number;
  userId?: string;
  conversationId?: string;
}

export interface CompletionOutput {
  content: string;
  provider: string; // the one that really answered (it may be the fallback)
  model: string;
  usage: { inputTokens: number; outputTokens: number };
  costUsd: number | null;
  latencyMs: number;
  cached: boolean; // → `X-Cache: HIT|MISS`
}

type Cached = Pick<CompletionOutput, 'content' | 'usage'>;

/**
 * ONE non-streaming LLM call, done properly: cache? → call → measure → log.
 * Both `POST /chat` and `POST /conversations/:id/chat` go through here, so
 * every completion is logged the same way.
 */
@Injectable()
export class CompletionService {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    private readonly callLog: LlmCallLog,
    private readonly cache: LlmCache,
  ) {}

  async complete(input: CompletionInput): Promise<CompletionOutput> {
    const { messages, temperature, maxTokens, userId, conversationId } = input;
    const request = { messages, temperature, maxTokens };
    const base = { userId, conversationId, kind: 'chat' as const, request };
    const meta = { provider: this.llm.name, model: this.llm.model };
    const started = Date.now();

    const cacheKey = LlmCache.isCacheable(temperature)
      ? this.cache.key({ ...meta, messages, temperature, maxTokens })
      : undefined;
    const hit = cacheKey ? await this.cache.get<Cached>(cacheKey) : undefined;
    if (hit) {
      const latencyMs = Date.now() - started;
      // Still logged: a hit is a real request, it just cost nothing.
      await this.callLog.record({
        ...base,
        ...meta,
        response: { content: hit.content, cached: true },
        status: 'ok',
        usage: hit.usage,
        costUsd: 0,
        latencyMs,
      });
      return { ...hit, ...meta, costUsd: 0, latencyMs, cached: true };
    }

    try {
      const result = await this.llm.chat({ messages, temperature, maxTokens });
      // Never cache a fallback answer: it would outlive the primary's outage.
      if (cacheKey && !result.fallback)
        await this.cache.set(cacheKey, { content: result.content, usage: result.usage });
      const latencyMs = Date.now() - started; // always measure LLM latency
      const served = result.fallback ?? meta;
      const costUsd = computeCostUsd(served.model, result.usage);
      await this.callLog.record({
        ...base,
        ...served,
        servedBy: result.fallback ? 'fallback' : 'primary',
        response: { content: result.content },
        status: 'ok',
        usage: result.usage,
        cachedInputTokens: result.cachedInputTokens,
        costUsd,
        latencyMs,
        attempts: result.attempts,
      });
      const { content, usage } = result;
      return { content, ...served, usage, costUsd, latencyMs, cached: false };
    } catch (err) {
      await this.callLog.record({
        ...base,
        ...meta,
        status: 'error',
        error: (err as Error).message, // our UpstreamError message: no key, no upstream body
        latencyMs: Date.now() - started,
        attempts: err instanceof UpstreamError ? err.attempts : 1,
      });
      throw err;
    }
  }

  /** One `llm_calls` row per stream, written AFTER it ends (ok, error or aborted). */
  async recordStream(
    ctx: { request: unknown; userId: string; conversationId?: string },
    outcome: StreamOutcome,
  ): Promise<void> {
    const served = outcome.fallback ?? { provider: this.llm.name, model: this.llm.model };
    await this.callLog.record({
      ...ctx,
      kind: 'stream',
      ...served,
      servedBy: outcome.usage && (outcome.fallback ? 'fallback' : 'primary'), // only if it finished
      response: { content: outcome.text },
      status: outcome.status,
      error: outcome.error,
      usage: outcome.usage,
      cachedInputTokens: outcome.cachedInputTokens,
      // Aborted streams have no final usage; tokens already generated were
      // still billed — an honest log would estimate them (Week 2: tokenizers).
      costUsd: outcome.usage ? computeCostUsd(served.model, outcome.usage) : null,
      latencyMs: outcome.latencyMs,
      attempts: outcome.attempts,
    });
  }
}
