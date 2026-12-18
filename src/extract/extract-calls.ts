import { Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { LlmCallLog, type LlmCallEntry } from '../llm-calls/llm-call-log';
import {
  LLM_PROVIDER,
  type ChatMessage,
  type ExtractMethod,
  type ExtractResult,
  type LlmProvider,
} from '../llm/llm-provider.interface';
import { computeCostUsd } from '../llm/pricing';
import { UpstreamError } from '../llm/upstream.error';
import { INVOICE_SCHEMA } from './invoice.schema';

export const EXTRACT_MAX_TOKENS = 2048;

/** One extraction call to the provider, logged — the pipeline (ExtractService) calls it 1–2×. */
@Injectable()
export class ExtractCalls {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    private readonly callLog: LlmCallLog,
  ) {}

  /** One provider call = one llm_calls row (the repair call gets its own). */
  async call(messages: ChatMessage[], method: ExtractMethod, userId?: string) {
    const started = Date.now();
    try {
      const result: ExtractResult = await this.llm.extract({
        messages,
        method,
        schema: INVOICE_SCHEMA,
        maxTokens: EXTRACT_MAX_TOKENS,
      });
      await this.log(userId, messages, method, {
        response: { raw: result.raw },
        usage: result.usage,
        costUsd: computeCostUsd(this.llm.model, result.usage),
        latencyMs: Date.now() - started,
        attempts: result.attempts,
      });
      return result;
    } catch (err) {
      const attempts = err instanceof UpstreamError ? err.attempts : 1;
      await this.log(userId, messages, method, {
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
    userId: string | undefined,
    messages: ChatMessage[],
    method: ExtractMethod,
    rest: Partial<LlmCallEntry> & { latencyMs: number },
  ) {
    return this.callLog.record({
      userId,
      kind: 'extract',
      provider: this.llm.name,
      model: this.llm.model,
      request: { messages, method, schema: INVOICE_SCHEMA.name },
      status: 'ok',
      ...rest,
    });
  }
}
