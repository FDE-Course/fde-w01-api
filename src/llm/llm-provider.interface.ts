/**
 * THE CONTRACT every LLM integration must satisfy.
 *
 * Design-pattern note (good question to ask the class!):
 *  - This interface is the "Target" of the ADAPTER pattern. Each vendor SDK
 *    (OpenAI, Anthropic, ...) has its own request/response shapes; each provider
 *    class ADAPTS that vendor API to this one shape.
 *  - ChatService depends only on this interface, never on a vendor SDK.
 *    That is the Dependency Inversion Principle ("depend on abstractions").
 *  - Which adapter gets used is decided by a FACTORY provider in llm.module.ts.
 */

export type ChatRole = 'system' | 'user' | 'assistant';
export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ChatParams {
  messages: ChatMessage[];
  temperature: number;
  maxTokens: number;
  // Lets the caller cancel the upstream HTTP request (client hung up, timeout).
  // Cancelling = we stop paying for tokens nobody will read.
  signal?: AbortSignal;
}

/** Which provider + model answered. Only set (as `fallback`) when it was NOT the primary. */
export interface ModelRef {
  provider: string;
  model: string;
}

export interface ChatResult {
  content: string;
  usage: { inputTokens: number; outputTokens: number };
  // PROMPT CACHING: the provider recognised the start of our prompt and charged less
  // for those tokens. Not our Redis cache, which skips the call completely.
  // null/undefined = the provider didn't report it. Never guess a 0.
  cachedInputTokens?: number | null;
  attempts?: number; // filled in by ResilientLlmProvider (1 = no retry needed)
  fallback?: ModelRef; // set by FallbackLlmProvider
}

// A stream is a sequence of `token` chunks followed by exactly one `done`.
// A discriminated union (`type` field) lets TypeScript narrow each case in a switch.
export type StreamChunk =
  | { type: 'token'; text: string }
  | {
      type: 'done';
      usage: { inputTokens: number; outputTokens: number };
      cachedInputTokens?: number | null;
      attempts?: number;
      fallback?: ModelRef;
    };

/**
 * STRUCTURED OUTPUT: three ways to ask a model for JSON (the Day 3 lab).
 *   json_mode   — "answer with valid JSON"; the schema is only described in the prompt
 *   json_schema — the API constrains the output to our JSON Schema
 *   tool_call   — the model "calls a function" whose parameters ARE our schema
 */
export type ExtractMethod = 'json_mode' | 'json_schema' | 'tool_call';
export const EXTRACT_METHODS = ['json_mode', 'json_schema', 'tool_call'] as const;

export interface ExtractParams {
  messages: ChatMessage[];
  method: ExtractMethod;
  schema: { name: string; description: string; jsonSchema: Record<string, unknown> };
  maxTokens: number;
  temperature?: number; // default 0: the most likely reading, not creativity
  model?: string; // overrides the provider's default model for this call
  signal?: AbortSignal;
}

export interface ExtractResult {
  raw: string; // the JSON TEXT the model produced — validating it is the caller's job
  usage: { inputTokens: number; outputTokens: number };
  cachedInputTokens?: number | null;
  attempts?: number;
  fallback?: ModelRef; // set by FallbackLlmProvider
}

export interface LlmProvider {
  readonly name: string; // e.g. "groq" — shown in /health and responses
  readonly model: string; // e.g. "openai/gpt-oss-120b"
  chat(params: ChatParams): Promise<ChatResult>;
  // AsyncIterable = consumable with `for await (const chunk of provider.stream(...))`.
  stream(params: ChatParams): AsyncIterable<StreamChunk>;
  extract(params: ExtractParams): Promise<ExtractResult>;
}

/**
 * DI token. Interfaces vanish at runtime (TypeScript erases them), so Nest
 * cannot use `LlmProvider` itself as an injection key. A unique Symbol can.
 * Usage: `constructor(@Inject(LLM_PROVIDER) private llm: LlmProvider) {}`
 */
export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

/**
 * DI token for the RAW vendor adapter (built by the factory). Only
 * ResilientLlmProvider injects it; everyone else uses LLM_PROVIDER, which is
 * the adapter wrapped with timeout + retries (+ fallback). Tests override LLM_ADAPTER with
 * a flaky fake to exercise the retry logic end to end.
 */
export const LLM_ADAPTER = Symbol('LLM_ADAPTER');

/** DI token for the second provider (LLM_FALLBACK_*), or null when none is configured. */
export const LLM_FALLBACK = Symbol('LLM_FALLBACK');
