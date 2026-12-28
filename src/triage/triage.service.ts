import {
  BadRequestException,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { ExtractCalls } from '../extract/extract-calls';
import {
  EXTRACT_MAX_TOKENS,
  type StructuredRequest,
  type Usage,
} from '../extract/structured.types';
import { LlmCache } from '../llm/llm-cache';
import { LLM_PROVIDER, type LlmProvider } from '../llm/llm-provider.interface';
import { PromptRegistry, type Prompt } from '../prompts/prompt-registry';
import { TRIAGE_TARGET, type TriageResult } from './triage.schema';

const PROMPT_NAME = 'triage';

export interface TriageResponse {
  data: TriageResult | null;
  valid: boolean; // passed the Zod schema (possibly after the repair call)
  repaired: boolean; // the FIRST answer was invalid, the repair call fixed it
  errors: string[]; // Zod errors when invalid
  servedBy: 'primary' | 'fallback'; // which model gave this answer
  promptVersion: string;
  model: string;
  usage: Usage;
  cachedInputTokens: number | null; // the provider's prompt cache; null = not reported
  costUsd: number | null;
  latencyMs: number;
}

/** Support email in, validated labels out. Same ask → validate → repair steps as /extract. */
@Injectable()
export class TriageService implements OnApplicationBootstrap {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    private readonly calls: ExtractCalls,
    private readonly cache: LlmCache,
    private readonly prompts: PromptRegistry,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Fail fast: a wrong TRIAGE_PROMPT_VERSION stops the boot, not the first request. */
  onApplicationBootstrap(): void {
    this.prompts.get(PROMPT_NAME, this.defaultVersion());
  }

  versions() {
    return this.prompts
      .list(PROMPT_NAME)
      .map(({ version, description }) => ({ version, description }));
  }

  async triage(
    email: string,
    opts: { promptVersion?: string; userId?: string; useCache?: boolean } = {},
  ): Promise<{ body: TriageResponse; cached: boolean }> {
    const started = Date.now();
    const prompt = this.promptOr400(opts.promptVersion ?? this.defaultVersion());
    const model = prompt.model ?? this.llm.model;
    const req: StructuredRequest<TriageResult> = {
      target: TRIAGE_TARGET,
      messages: prompt.messages({ email }),
      method: prompt.method,
      temperature: prompt.temperature,
      model: prompt.model,
      prompt: { name: prompt.name, version: prompt.version },
      userId: opts.userId,
    };

    // The eval opts out: a cached answer would hide what a prompt change costs.
    const cacheKey = opts.useCache === false ? undefined : this.cacheKey(req, model, prompt);
    const hit = cacheKey ? await this.cache.get<TriageResponse>(cacheKey) : undefined;
    if (hit) {
      const body = { ...hit, costUsd: 0, latencyMs: Date.now() - started };
      await this.calls.log(req, {
        response: { ...hit.data, cached: true },
        usage: hit.usage, // no cachedInputTokens: the provider was never called
        costUsd: 0,
        latencyMs: body.latencyMs,
      });
      return { body, cached: true };
    }

    const { check, ...result } = await this.calls.callWithRepair(req);
    const body: TriageResponse = {
      data: check.ok ? check.data : null,
      valid: check.ok,
      errors: check.ok ? [] : check.errors,
      ...result, // repaired, servedBy, model, usage, cachedInputTokens, costUsd
      promptVersion: prompt.version,
      latencyMs: Date.now() - started,
    };
    // Never cache a bad answer, nor a fallback one: it would outlive the primary's outage.
    if (cacheKey && body.valid && body.servedBy === 'primary') {
      await this.cache.set(cacheKey, body);
    }
    return { body, cached: false };
  }

  /** The version is part of the key: v3 and v4 must never answer for each other. */
  private cacheKey(req: StructuredRequest<TriageResult>, model: string, prompt: Prompt) {
    if (!LlmCache.isCacheable(prompt.temperature)) return undefined;
    return this.cache.key({
      provider: this.llm.name,
      model,
      messages: req.messages,
      temperature: prompt.temperature,
      maxTokens: EXTRACT_MAX_TOKENS,
      schemaName: `${prompt.name}@${prompt.version}:${req.method}`,
    });
  }

  private promptOr400(version: string): Prompt {
    const prompt = this.prompts.find(PROMPT_NAME, version);
    if (prompt) return prompt;
    const available = this.versions().map((v) => v.version);
    throw new BadRequestException({ error: 'unknown_prompt_version', version, available });
  }

  private defaultVersion(): string {
    return this.config.get('TRIAGE_PROMPT_VERSION', { infer: true });
  }
}
