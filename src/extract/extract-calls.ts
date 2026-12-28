import { Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { LlmCallLog, type LlmCallEntry } from '../llm-calls/llm-call-log';
import { logFallback, refOf } from '../llm/fallback-llm';
import {
  LLM_FALLBACK,
  LLM_PROVIDER,
  type ExtractResult,
  type LlmProvider,
} from '../llm/llm-provider.interface';
import { computeCostUsd } from '../llm/pricing';
import { UpstreamError } from '../llm/upstream.error';
import { repairMessages } from './prompts';
import {
  EXTRACT_MAX_TOKENS,
  type StructuredOutcome,
  type StructuredRequest,
} from './structured.types';
import { parseStructured, type Validation } from './validate';

/** One provider answer, plus which model really gave it and what it cost. */
type CallResult = ExtractResult & { model: string; costUsd: number | null };

/** Structured LLM calls, shared by /extract and /triage: ask, validate, repair, fall back, log. */
@Injectable()
export class ExtractCalls {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    @Inject(LLM_FALLBACK) private readonly fallback: LlmProvider | null,
    private readonly callLog: LlmCallLog,
  ) {}

  /** Ask → validate → at most ONE repair call → at most ONE call to the fallback model. */
  async callWithRepair<T>(req: StructuredRequest<T>): Promise<StructuredOutcome<T>> {
    const first = await this.call(req);
    const check = parseStructured(first.raw, req.target.zod);
    if (check.ok) return outcome(check, [first]);

    // Show the model its own output and the Zod errors. Ask whoever answered first.
    const repairReq = { ...req, messages: repairMessages(req.messages, first.raw, check.errors) };
    const llm = first.fallback && this.fallback ? this.fallback : this.llm;
    const second = await this.call(repairReq, llm);
    const recheck = parseStructured(second.raw, req.target.zod);
    if (recheck.ok) return outcome(recheck, [first, second], true);

    if (this.fallback && !second.fallback) {
      logFallback('output still invalid after the repair');
      // The ORIGINAL messages: a fresh start, without the primary's bad output.
      // If the fallback fails as well, we report the invalid answer we already have.
      const third = await this.call(req, this.fallback).catch(() => undefined);
      if (third) return outcome(parseStructured(third.raw, req.target.zod), [first, second, third]);
    }
    return outcome(recheck, [first, second]);
  }

  /** One logged request to a provider (the repair and the fallback call get their own row). */
  private async call(req: StructuredRequest<unknown>, llm = this.llm): Promise<CallResult> {
    const { target, messages, method, temperature } = req;
    const direct = llm === this.fallback ? refOf(llm) : undefined;
    const requestedModel = direct ? undefined : req.model; // `model` belongs to the primary
    const started = Date.now();
    try {
      const result = await llm.extract({
        messages,
        method,
        schema: target.schema,
        maxTokens: EXTRACT_MAX_TOKENS,
        temperature,
        model: requestedModel,
      });
      const fallback = result.fallback ?? direct;
      const model = fallback?.model ?? requestedModel ?? llm.model;
      const costUsd = computeCostUsd(model, result.usage);
      await this.log(req, {
        ...fallback, // provider + model, when it was the fallback
        servedBy: fallback ? 'fallback' : 'primary',
        response: { raw: result.raw },
        usage: result.usage,
        cachedInputTokens: result.cachedInputTokens,
        costUsd,
        latencyMs: Date.now() - started,
        attempts: result.attempts,
      });
      return { ...result, fallback, model, costUsd };
    } catch (err) {
      await this.log(req, {
        ...direct,
        status: 'error',
        error: (err as Error).message,
        latencyMs: Date.now() - started,
        attempts: err instanceof UpstreamError ? err.attempts : 1,
      });
      // 400 = "I don't support that parameter" (e.g. json_schema on some
      // providers). For the lab that's a FINDING, reported as 422, not a bug.
      if (err instanceof UpstreamError && err.status === 400) {
        throw new UnprocessableEntityException({
          error: 'method_not_supported',
          method,
          provider: llm.name,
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

/** Adds up what all the calls used; the LAST call is the one that produced the answer. */
function outcome<T>(check: Validation<T>, calls: CallResult[], repaired = false) {
  const last = calls[calls.length - 1];
  const sum = (pick: (c: CallResult) => number) => calls.reduce((n, c) => n + pick(c), 0);
  const reported = calls.some((c) => c.cachedInputTokens != null); // null = never reported
  const priced = calls.every((c) => c.costUsd !== null); // one unknown price → total unknown
  return {
    check,
    repaired,
    servedBy: last.fallback ? ('fallback' as const) : ('primary' as const),
    model: last.model,
    usage: {
      inputTokens: sum((c) => c.usage.inputTokens),
      outputTokens: sum((c) => c.usage.outputTokens),
    },
    cachedInputTokens: reported ? sum((c) => c.cachedInputTokens ?? 0) : null,
    costUsd: priced ? Number(sum((c) => c.costUsd ?? 0).toFixed(6)) : null,
  };
}
