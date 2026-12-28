import OpenAI from 'openai';
import type {
  ChatParams,
  ChatResult,
  ExtractParams,
  ExtractResult,
  LlmProvider,
  StreamChunk,
} from './llm-provider.interface';
import { extractRequestFields, readExtractedJson } from './openai-extract';
import { toUpstreamError } from './upstream.error';

export interface OpenAiCompatibleOptions {
  name: string; // openai | groq | gemini | openrouter
  model: string;
  apiKey: string;
  baseURL: string;
  timeoutMs: number;
}

/**
 * ADAPTER #1 — one class, FOUR vendors.
 *
 * The "OpenAI Chat Completions" wire format became a de-facto standard: Groq,
 * Gemini, OpenRouter (and Ollama, vLLM, ...) expose the same endpoint. So the
 * official `openai` SDK works for all of them — only `baseURL` and the key
 * change. That's why the factory can reuse this class for 4 providers.
 */
export class OpenAiCompatibleProvider implements LlmProvider {
  readonly name: string;
  readonly model: string;
  private readonly client: OpenAI;

  constructor(opts: OpenAiCompatibleOptions) {
    this.name = opts.name;
    this.model = opts.model;
    this.client = new OpenAI({
      apiKey: opts.apiKey,
      baseURL: opts.baseURL,
      timeout: opts.timeoutMs, // per attempt, in ms
      // Retries happen in ONE place we control and count: ResilientLlmProvider.
      maxRetries: 0,
      // OpenRouter asks apps to identify themselves (used for their rankings).
      defaultHeaders:
        opts.name === 'openrouter'
          ? { 'HTTP-Referer': 'http://localhost:3000', 'X-Title': 'FDE Course' }
          : undefined,
    });
  }

  async chat(params: ChatParams): Promise<ChatResult> {
    try {
      const res = await this.client.chat.completions.create(this.body(params), {
        signal: params.signal,
      });
      return {
        content: res.choices[0]?.message?.content ?? '',
        usage: {
          inputTokens: res.usage?.prompt_tokens ?? 0,
          outputTokens: res.usage?.completion_tokens ?? 0,
        },
        cachedInputTokens: cachedTokens(res.usage),
      };
    } catch (err) {
      throw toUpstreamError(err, this.name, OpenAI); // vendor error -> our error
    }
  }

  async *stream(params: ChatParams): AsyncIterable<StreamChunk> {
    try {
      const stream = await this.client.chat.completions.create(
        // include_usage: ask for a final chunk carrying token counts.
        { ...this.body(params), stream: true, stream_options: { include_usage: true } },
        // The signal is wired into fetch(): abort() closes the upstream socket.
        { signal: params.signal },
      );

      let chunks = 0;
      let usage: { inputTokens: number; outputTokens: number } | undefined;
      let cachedInputTokens: number | null = null;
      for await (const chunk of stream) {
        const text = chunk.choices[0]?.delta?.content;
        if (text) {
          chunks++;
          yield { type: 'token', text };
        }
        if (chunk.usage) {
          usage = {
            inputTokens: chunk.usage.prompt_tokens,
            outputTokens: chunk.usage.completion_tokens,
          };
          cachedInputTokens = cachedTokens(chunk.usage);
        }
      }
      // Some "compatible" providers ignore include_usage. Fall back to counting
      // chunks — approximate (a chunk is often, not always, one token).
      yield {
        type: 'done',
        usage: usage ?? { inputTokens: 0, outputTokens: chunks },
        cachedInputTokens,
      };
    } catch (err) {
      throw toUpstreamError(err, this.name, OpenAI);
    }
  }

  async extract(params: ExtractParams): Promise<ExtractResult> {
    try {
      const base = this.body({
        messages: params.messages,
        temperature: params.temperature ?? 0,
        maxTokens: params.maxTokens,
        model: params.model,
      });
      const res = await this.client.chat.completions.create(
        { ...base, ...extractRequestFields(params) },
        { signal: params.signal },
      );
      return {
        raw: readExtractedJson(params, res),
        usage: {
          inputTokens: res.usage?.prompt_tokens ?? 0,
          outputTokens: res.usage?.completion_tokens ?? 0,
        },
        cachedInputTokens: cachedTokens(res.usage),
      };
    } catch (err) {
      throw toUpstreamError(err, this.name, OpenAI);
    }
  }

  /**
   * "Compatible" is never 100%. Vendor quirks belong INSIDE the adapter so
   * nobody else has to know. OpenAI's current reasoning models reject
   * `max_tokens` (renamed `max_completion_tokens`) and any non-default
   * `temperature`, so for `openai` we send the new name and skip temperature.
   */
  private body(params: ChatParams & { model?: string }) {
    const base = { model: params.model ?? this.model, messages: params.messages };
    if (this.name === 'openai') return { ...base, max_completion_tokens: params.maxTokens };
    return { ...base, max_tokens: params.maxTokens, temperature: params.temperature };
  }
}

/** Already INCLUDED in prompt_tokens. Not every "compatible" vendor reports it → null. */
const cachedTokens = (usage?: OpenAI.CompletionUsage | null): number | null =>
  usage?.prompt_tokens_details?.cached_tokens ?? null;
