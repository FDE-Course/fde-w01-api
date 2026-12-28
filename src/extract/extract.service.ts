import { Inject, Injectable } from '@nestjs/common';
import { LlmCache } from '../llm/llm-cache';
import { LLM_PROVIDER, type ExtractMethod, type LlmProvider } from '../llm/llm-provider.interface';
import { checkInvoiceRules } from './business-rules';
import { ExtractCalls } from './extract-calls';
import { INVOICE_SCHEMA, INVOICE_TARGET, type Invoice } from './invoice.schema';
import { extractionMessages } from './prompts';
import { EXTRACT_MAX_TOKENS, type Usage } from './structured.types';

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
      await this.calls.log(
        { target: INVOICE_TARGET, messages, method, userId: opts.userId },
        {
          response: { ...hit.data, cached: true },
          usage: hit.usage,
          costUsd: 0,
          latencyMs: body.latencyMs,
        },
      );
      return { body, cached: true };
    }

    // Steps 1–3 live in ExtractCalls because /triage needs exactly the same ones.
    const { check, usage, repaired, costUsd, servedBy } = await this.calls.callWithRepair({
      target: INVOICE_TARGET,
      messages,
      method,
      userId: opts.userId,
    });

    const body: ExtractResponse = {
      data: check.ok ? check.data : null,
      valid: check.ok,
      method,
      repaired,
      errors: check.ok ? checkInvoiceRules(check.data) : check.errors,
      usage,
      costUsd,
      latencyMs: Date.now() - started,
    };
    // Never cache a fallback answer: it would outlive the primary's outage.
    if (cacheKey && body.valid && servedBy === 'primary') await this.cache.set(cacheKey, body);
    return { body, cached: false };
  }
}
