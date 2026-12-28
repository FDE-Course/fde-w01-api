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

/** One structured request. The options after `method` are optional: /extract doesn't need them. */
export interface StructuredRequest<T> {
  target: StructuredTarget<T>;
  messages: ChatMessage[];
  method: ExtractMethod;
  userId?: string;
  temperature?: number;
  model?: string; // overrides LLM_MODEL
  prompt?: { name: string; version: string }; // logged, so every answer can be traced back
}

export interface StructuredOutcome<T> {
  check: Validation<T>;
  usage: Usage;
  cachedInputTokens: number | null;
  repaired: boolean;
}

/** Structured LLM calls, shared by /extract and /triage: ask, validate, repair once, log. */
@Injectable()
export class ExtractCalls {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    private readonly callLog: LlmCallLog,
  ) {}

  /** Ask → validate → at most ONE repair call that shows the model its own Zod errors. */
  async callWithRepair<T>(req: StructuredRequest<T>): Promise<StructuredOutcome<T>> {
    const first = await this.call(req);
    const cached = first.cachedInputTokens ?? null;
    const check = parseStructured(first.raw, req.target.zod);
    if (check.ok) return { check, usage: first.usage, cachedInputTokens: cached, repaired: false };

    const messages = repairMessages(req.messages, first.raw, check.errors);
    const second = await this.call({ ...req, messages });
    const recheck = parseStructured(second.raw, req.target.zod);
    return {
      check: recheck,
      usage: addUsage(first.usage, second.usage),
      cachedInputTokens: addReported(cached, second.cachedInputTokens ?? null),
      repaired: recheck.ok,
    };
  }

  /** One provider call = one llm_calls row (the repair call gets its own). */
  private async call(req: StructuredRequest<unknown>): Promise<ExtractResult> {
    const { target, messages, method, temperature, model } = req;
    const started = Date.now();
    try {
      const result = await this.llm.extract({
        messages,
        method,
        schema: target.schema,
        maxTokens: EXTRACT_MAX_TOKENS,
        temperature,
        model,
      });
      await this.log(req, {
        response: { raw: result.raw },
        usage: result.usage,
        cachedInputTokens: result.cachedInputTokens,
        costUsd: computeCostUsd(model ?? this.llm.model, result.usage),
        latencyMs: Date.now() - started,
        attempts: result.attempts,
      });
      return result;
    } catch (err) {
      const attempts = err instanceof UpstreamError ? err.attempts : 1;
      await this.log(req, {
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

  log(req: StructuredRequest<unknown>, rest: Partial<LlmCallEntry> & { latencyMs: number }) {
    const { target, messages, method, userId, model, prompt } = req;
    return this.callLog.record({
      userId,
      kind: target.kind,
      provider: this.llm.name,
      model: model ?? this.llm.model,
      request: { messages, method, schema: target.schema.name },
      prompt,
      status: 'ok',
      ...rest,
    });
  }
}

/** null = "not reported". Add only what was reported; never turn null into 0. */
const addReported = (a: number | null, b: number | null) =>
  a === null && b === null ? null : (a ?? 0) + (b ?? 0);

const addUsage = (a: Usage, b: Usage): Usage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});
