import { Inject, Injectable } from '@nestjs/common';
import { LlmCache } from '../llm/llm-cache';
import { LLM_PROVIDER, type ExtractMethod, type LlmProvider } from '../llm/llm-provider.interface';
import { computeCostUsd } from '../llm/pricing';
import { checkInvoiceRules } from './business-rules';
import { EXTRACT_MAX_TOKENS, ExtractCalls } from './extract-calls';
import { INVOICE_SCHEMA, type Invoice } from './invoice.schema';
import { extractionMessages, repairMessages } from './prompts';
import { parseInvoice } from './validate';

type Usage = { inputTokens: number; outputTokens: number };

export interface ExtractResponse {
  data: Invoice | null;
  valid: boolean; // passed the Zod schema (possibly after the repair call)
  method: ExtractMethod;
  repaired: boolean; // the FIRST answer was invalid, the repair call fixed it
  errors: string[]; // schema errors if invalid, else business-rule failures
  usage: Usage;
  costUsd: number | null;
  latencyMs: number;
}

/**
 * ┌────────────── STRUCTURED OUTPUT PIPELINE ──────────────┐
 * │ 1. ask (json_mode | json_schema | tool_call)           │
 * │ 2. parse JSON → Zod safeParse                          │
 * │ 3. invalid? ONE repair call with the Zod errors        │
 * │ 4. valid? business rules (do the numbers add up?)      │
 * └────────────────────────────────────────────────────────┘
 * Never trust LLM output just because it looks like JSON.
 */
@Injectable()
export class ExtractService {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    private readonly calls: ExtractCalls,
    private readonly cache: LlmCache,
  ) {}

  async extract(
    text: string,
    method: ExtractMethod,
    opts: { userId?: string; useCache?: boolean } = {},
  ): Promise<{ body: ExtractResponse; cached: boolean }> {
    const started = Date.now();
    const messages = extractionMessages(text, method);

    // Extraction runs at temperature 0 → always cacheable (unless the eval opts out).
    const cacheKey =
      opts.useCache === false
        ? undefined
        : this.cache.key({
            provider: this.llm.name,
            model: this.llm.model,
            messages: text,
            temperature: 0,
            maxTokens: EXTRACT_MAX_TOKENS,
            schemaName: `${INVOICE_SCHEMA.name}:${method}`,
          });
    const hit = cacheKey ? await this.cache.get<ExtractResponse>(cacheKey) : undefined;
    if (hit) {
      const body = { ...hit, costUsd: 0, latencyMs: Date.now() - started };
      await this.calls.log(opts.userId, messages, method, {
        response: { ...hit.data, cached: true },
        usage: hit.usage,
        costUsd: 0,
        latencyMs: body.latencyMs,
      });
      return { body, cached: true };
    }

    const first = await this.calls.call(messages, method, opts.userId);
    let check = parseInvoice(first.raw);
    let usage = first.usage;
    let repaired = false;

    if (!check.ok) {
      const second = await this.calls.call(
        repairMessages(messages, first.raw, check.errors),
        method,
        opts.userId,
      );
      usage = addUsage(usage, second.usage);
      check = parseInvoice(second.raw);
      repaired = check.ok;
    }

    const body: ExtractResponse = {
      data: check.ok ? check.data : null,
      valid: check.ok,
      method,
      repaired,
      errors: check.ok ? checkInvoiceRules(check.data) : check.errors,
      usage,
      costUsd: computeCostUsd(this.llm.model, usage),
      latencyMs: Date.now() - started,
    };
    if (cacheKey && body.valid) await this.cache.set(cacheKey, body);
    return { body, cached: false };
  }
}

const addUsage = (a: Usage, b: Usage): Usage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});
