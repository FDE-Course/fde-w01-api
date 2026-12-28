import { Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { z } from 'zod';
import { LlmCallLog, type LlmCallEntry, type LlmCallKind } from '../llm-calls/llm-call-log';
import {
  LLM_PROVIDER,
  type ChatMessage,
  type ExtractMethod,
  type ExtractParams,
  type ExtractResult,
  type LlmProvider,
} from '../llm/llm-provider.interface';
import { computeCostUsd } from '../llm/pricing';
import { UpstreamError } from '../llm/upstream.error';
import { repairMessages } from './prompts';
import { parseStructured, type Validation } from './validate';

export const EXTRACT_MAX_TOKENS = 2048;

export type Usage = { inputTokens: number; outputTokens: number };

/** WHAT we want back. /extract asks for an invoice, /triage for a triage result; the rest is shared. */
export interface StructuredTarget<T> {
  kind: LlmCallKind; // how the call is labelled in llm_calls
  schema: ExtractParams['schema']; // what we ASK for (JSON Schema)
  zod: z.ZodType<T>; // what we ACCEPT
}

/** Structured LLM calls, shared by /extract and /triage: ask, validate, repair once, log. */
@Injectable()
export class ExtractCalls {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    private readonly callLog: LlmCallLog,
  ) {}

  /** Ask → validate → at most ONE repair call that shows the model its own Zod errors. */
  async callWithRepair<T>(
    target: StructuredTarget<T>,
    messages: ChatMessage[],
    method: ExtractMethod,
    userId?: string,
  ): Promise<{ check: Validation<T>; usage: Usage; repaired: boolean }> {
    const first = await this.call(target, messages, method, userId);
    const check = parseStructured(first.raw, target.zod);
    if (check.ok) return { check, usage: first.usage, repaired: false };

    const retry = repairMessages(messages, first.raw, check.errors);
    const second = await this.call(target, retry, method, userId);
    const recheck = parseStructured(second.raw, target.zod);
    return { check: recheck, usage: addUsage(first.usage, second.usage), repaired: recheck.ok };
  }

  /** One provider call = one llm_calls row (the repair call gets its own). */
  private async call(
    target: StructuredTarget<unknown>,
    messages: ChatMessage[],
    method: ExtractMethod,
    userId?: string,
  ) {
    const started = Date.now();
    try {
      const result: ExtractResult = await this.llm.extract({
        messages,
        method,
        schema: target.schema,
        maxTokens: EXTRACT_MAX_TOKENS,
      });
      await this.log(target, userId, messages, method, {
        response: { raw: result.raw },
        usage: result.usage,
        costUsd: computeCostUsd(this.llm.model, result.usage),
        latencyMs: Date.now() - started,
        attempts: result.attempts,
      });
      return result;
    } catch (err) {
      const attempts = err instanceof UpstreamError ? err.attempts : 1;
      await this.log(target, userId, messages, method, {
        status: 'error',
        error: (err as Error).message,
        latencyMs: Date.now() - started,
        attempts,
      });
      // 400 = "I don't support that parameter" (e.g. json_schema on some
      // providers). For the lab that's a FINDING, reported as 422, not a bug.
      if (err instanceof UpstreamError && err.status === 400) {
        throw new UnprocessableEntityException({
          error: 'method_not_supported',
          method,
          provider: this.llm.name,
        });
      }
      throw err;
    }
  }

  log(
    target: StructuredTarget<unknown>,
    userId: string | undefined,
    messages: ChatMessage[],
    method: ExtractMethod,
    rest: Partial<LlmCallEntry> & { latencyMs: number },
  ) {
    return this.callLog.record({
      userId,
      kind: target.kind,
      provider: this.llm.name,
      model: this.llm.model,
      request: { messages, method, schema: target.schema.name },
      status: 'ok',
      ...rest,
    });
  }
}

const addUsage = (a: Usage, b: Usage): Usage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});
