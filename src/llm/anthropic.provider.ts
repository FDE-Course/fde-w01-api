import Anthropic from '@anthropic-ai/sdk';
import type {
  ChatMessage,
  ChatParams,
  ChatResult,
  ExtractParams,
  ExtractResult,
  LlmProvider,
  StreamChunk,
} from './llm-provider.interface';
import { toUpstreamError } from './upstream.error';

export interface AnthropicOptions {
  model: string; // e.g. claude-haiku-5-5
  apiKey: string;
  timeoutMs: number;
}

/**
 * ADAPTER #2 — Anthropic's Messages API has a DIFFERENT shape from OpenAI's:
 *  - `system` is a top-level field, not a message with role "system";
 *  - responses are a list of content blocks, not `choices[0].message`;
 *  - streaming emits typed events (content_block_delta, ...), not chunks;
 *  - usage is `input_tokens` / `output_tokens`.
 * This class hides all of that behind our LlmProvider interface.
 */
export class AnthropicProvider implements LlmProvider {
  readonly name = 'anthropic';
  readonly model: string;
  private readonly client: Anthropic;

  constructor(opts: AnthropicOptions) {
    this.model = opts.model;
    // maxRetries: 0 — retries happen in ResilientLlmProvider, where they are counted and logged.
    this.client = new Anthropic({ apiKey: opts.apiKey, timeout: opts.timeoutMs, maxRetries: 0 });
  }

  async chat(params: ChatParams): Promise<ChatResult> {
    try {
      const msg = await this.client.messages.create(this.body(params), { signal: params.signal });
      // Keep only text blocks (a response can also hold thinking/tool blocks).
      const content = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      return {
        content,
        usage: { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens },
        cachedInputTokens: msg.usage.cache_read_input_tokens, // NOT part of input_tokens here
      };
    } catch (err) {
      throw toUpstreamError(err, this.name, Anthropic);
    }
  }

  async *stream(params: ChatParams): AsyncIterable<StreamChunk> {
    try {
      // messages.stream() = SSE under the hood + helpers like finalMessage().
      const stream = this.client.messages.stream(this.body(params), { signal: params.signal });
      for await (const event of stream) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          yield { type: 'token', text: event.delta.text };
        }
      }
      // Exact token usage comes with the final assembled message.
      const final = await stream.finalMessage();
      yield {
        type: 'done',
        usage: { inputTokens: final.usage.input_tokens, outputTokens: final.usage.output_tokens },
        cachedInputTokens: final.usage.cache_read_input_tokens,
      };
    } catch (err) {
      throw toUpstreamError(err, this.name, Anthropic);
    }
  }

  /**
   * Anthropic has ONE structured-output mechanism here: tool use. So all three
   * lab methods (json_mode, json_schema, tool_call) map to the same request —
   * a forced `save_<schema>` tool whose `input_schema` is our JSON Schema.
   * Expect identical reliability numbers per method for this provider.
   */
  async extract(params: ExtractParams): Promise<ExtractResult> {
    const name = `save_${params.schema.name}`;
    try {
      const msg = await this.client.messages.create(
        {
          ...this.body({
            messages: params.messages,
            temperature: params.temperature ?? 0,
            maxTokens: params.maxTokens,
            model: params.model,
          }),
          tools: [
            {
              name,
              description: params.schema.description,
              input_schema: params.schema.jsonSchema as Anthropic.Tool.InputSchema,
            },
          ],
          tool_choice: { type: 'tool', name },
        },
        { signal: params.signal },
      );
      const toolUse = msg.content.find((b) => b.type === 'tool_use');
      return {
        raw: toolUse ? JSON.stringify(toolUse.input) : '',
        usage: { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens },
        cachedInputTokens: msg.usage.cache_read_input_tokens, // NOT part of input_tokens here
      };
    } catch (err) {
      throw toUpstreamError(err, this.name, Anthropic);
    }
  }

  /**
   * Translate our generic params into Anthropic's request shape.
   * NOTE: we deliberately do NOT forward `temperature` — current Claude models
   * reject non-default sampling parameters. Another quirk the adapter absorbs.
   */
  private body(params: ChatParams & { model?: string }) {
    // Anthropic takes the system prompt separately, so pull system messages out.
    const system = params.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const messages = params.messages
      .filter((m): m is ChatMessage & { role: 'user' | 'assistant' } => m.role !== 'system')
      .map((m) => ({ role: m.role, content: m.content }));

    return {
      model: params.model ?? this.model,
      max_tokens: params.maxTokens,
      messages,
      ...(system ? { system } : {}),
    };
  }
}
