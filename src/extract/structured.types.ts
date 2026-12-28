import type { z } from 'zod';
import type { LlmCallKind } from '../llm-calls/llm-call-log';
import type { ChatMessage, ExtractMethod, ExtractParams } from '../llm/llm-provider.interface';
import type { Validation } from './validate';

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
  repaired: boolean;
  servedBy: 'primary' | 'fallback'; // who produced the answer in `check`
  model: string;
  // Totals over every call made: first, repair and fallback.
  usage: Usage;
  cachedInputTokens: number | null;
  costUsd: number | null;
}
