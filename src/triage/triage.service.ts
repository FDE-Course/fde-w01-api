import { Inject, Injectable } from '@nestjs/common';
import { EXTRACT_MAX_TOKENS, ExtractCalls, type Usage } from '../extract/extract-calls';
import { LlmCache } from '../llm/llm-cache';
import {
  LLM_PROVIDER,
  type ChatMessage,
  type ExtractMethod,
  type LlmProvider,
} from '../llm/llm-provider.interface';
import { computeCostUsd } from '../llm/pricing';
import { TRIAGE_TARGET, type TriageResult } from './triage.schema';

/**
 * CLASS STARTING POINT: the prompt is a string buried in the code, and it is
 * weak on purpose. Ask the class: which version produced yesterday's answers?
 * Is a new wording better, or does it only feel better? How do we roll back?
 */
const PROMPT =
  'Classify this customer email. Reply in JSON with category, priority, orderId, language and summary.';
const METHOD: ExtractMethod = 'json_mode';

export interface TriageResponse {
  data: TriageResult | null;
  valid: boolean; // passed the Zod schema (possibly after the repair call)
  repaired: boolean; // the FIRST answer was invalid, the repair call fixed it
  errors: string[]; // Zod errors when invalid
  model: string;
  usage: Usage;
  costUsd: number | null;
  latencyMs: number;
}

/** Support email in, validated labels out. Same ask → validate → repair steps as /extract. */
@Injectable()
export class TriageService {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    private readonly calls: ExtractCalls,
    private readonly cache: LlmCache,
  ) {}

  async triage(email: string, userId?: string): Promise<{ body: TriageResponse; cached: boolean }> {
    const started = Date.now();
    const messages: ChatMessage[] = [
      { role: 'system', content: PROMPT },
      { role: 'user', content: email },
    ];

    // The key hashes the full messages, prompt included: edit the prompt and
    // old answers stop matching, instead of being served until the TTL ends.
    const cacheKey = this.cache.key({
      provider: this.llm.name,
      model: this.llm.model,
      messages,
      temperature: 0,
      maxTokens: EXTRACT_MAX_TOKENS,
      schemaName: `${TRIAGE_TARGET.schema.name}:${METHOD}`,
    });
    const hit = await this.cache.get<TriageResponse>(cacheKey);
    if (hit) {
      const body = { ...hit, costUsd: 0, latencyMs: Date.now() - started };
      await this.calls.log(TRIAGE_TARGET, userId, messages, METHOD, {
        response: { ...hit.data, cached: true },
        usage: hit.usage,
        costUsd: 0,
        latencyMs: body.latencyMs,
      });
      return { body, cached: true };
    }

    const { check, usage, repaired } = await this.calls.callWithRepair(
      TRIAGE_TARGET,
      messages,
      METHOD,
      userId,
    );
    const body: TriageResponse = {
      data: check.ok ? check.data : null,
      valid: check.ok,
      repaired,
      errors: check.ok ? [] : check.errors,
      model: this.llm.model,
      usage,
      costUsd: computeCostUsd(this.llm.model, usage),
      latencyMs: Date.now() - started,
    };
    if (body.valid) await this.cache.set(cacheKey, body); // never cache a bad answer
    return { body, cached: false };
  }
}
