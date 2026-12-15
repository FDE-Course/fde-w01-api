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

export interface ChatResult {
  content: string;
  usage: { inputTokens: number; outputTokens: number };
}

// A stream is a sequence of `token` chunks followed by exactly one `done`.
// A discriminated union (`type` field) lets TypeScript narrow each case in a switch.
export type StreamChunk =
  | { type: 'token'; text: string }
  | { type: 'done'; usage: { inputTokens: number; outputTokens: number } };

export interface LlmProvider {
  readonly name: string; // e.g. "groq" — shown in /health and responses
  readonly model: string; // e.g. "openai/gpt-oss-120b"
  chat(params: ChatParams): Promise<ChatResult>;
  // AsyncIterable = consumable with `for await (const chunk of provider.stream(...))`.
  stream(params: ChatParams): AsyncIterable<StreamChunk>;
}

/**
 * DI token. Interfaces vanish at runtime (TypeScript erases them), so Nest
 * cannot use `LlmProvider` itself as an injection key. A unique Symbol can.
 * Usage: `constructor(@Inject(LLM_PROVIDER) private llm: LlmProvider) {}`
 */
export const LLM_PROVIDER = Symbol('LLM_PROVIDER');
