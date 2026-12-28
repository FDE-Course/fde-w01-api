import { Injectable, Logger } from '@nestjs/common';
import { newId } from '../common/ids';
import { PrismaService } from '../db/prisma.service';
import type { Prisma } from '../generated/prisma/client';

export type LlmCallKind = 'chat' | 'stream' | 'extract' | 'triage';
export type LlmCallStatus = 'ok' | 'error' | 'aborted';

export interface LlmCallEntry {
  userId?: string;
  conversationId?: string;
  kind: LlmCallKind;
  provider: string;
  model: string;
  request: unknown; // messages + params we sent
  response?: unknown; // content or parsed object (+ `cached: true` on cache hits)
  status: LlmCallStatus;
  error?: string;
  usage?: { inputTokens: number; outputTokens: number };
  cachedInputTokens?: number | null; // null = the provider didn't report it
  servedBy?: 'primary' | 'fallback'; // unset when no model answered (error, cache hit)
  prompt?: { name: string; version: string }; // set for prompts from the registry
  costUsd?: number | null;
  latencyMs: number;
  attempts?: number;
}

/**
 * Every LLM call becomes one `llm_calls` row: cost tracking today, and in
 * Week 4 the raw material for evals ("replay last week's real prompts
 * against the new model").
 *
 * Golden rule: LOGGING MUST NEVER FAIL THE USER'S REQUEST. If the insert
 * throws (DB hiccup), we log a warning and move on.
 */
@Injectable()
export class LlmCallLog {
  private readonly logger = new Logger(LlmCallLog.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(entry: LlmCallEntry): Promise<void> {
    try {
      await this.prisma.llm_calls.create({
        data: {
          id: newId(),
          user_id: entry.userId,
          conversation_id: entry.conversationId,
          kind: entry.kind,
          provider: entry.provider,
          model: entry.model,
          request: entry.request as Prisma.InputJsonValue,
          response: (entry.response ?? undefined) as Prisma.InputJsonValue | undefined,
          status: entry.status,
          error: entry.error,
          input_tokens: entry.usage?.inputTokens,
          output_tokens: entry.usage?.outputTokens,
          cached_input_tokens: entry.cachedInputTokens,
          served_by: entry.servedBy,
          prompt_name: entry.prompt?.name,
          prompt_version: entry.prompt?.version,
          cost_usd: entry.costUsd ?? undefined,
          latency_ms: Math.round(entry.latencyMs),
          attempts: entry.attempts ?? 1,
        },
      });
    } catch (err) {
      this.logger.warn(`could not write llm_calls row: ${(err as Error).message}`);
    }
  }
}
