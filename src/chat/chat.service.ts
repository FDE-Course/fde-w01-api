import { Inject, Injectable } from '@nestjs/common';
import { ulid } from 'ulid';
import { LLM_PROVIDER, type LlmProvider, type StreamChunk } from '../llm/llm-provider.interface';
import type { ChatRequestDto } from './dto/chat-request.dto';

/**
 * The chat use-case. Notice what is NOT here: no `import OpenAI`, no
 * `import Anthropic`, no `if (provider === 'groq')`. We depend on the
 * LlmProvider ABSTRACTION; DI hands us whichever adapter the env selected.
 */
@Injectable()
export class ChatService {
  constructor(@Inject(LLM_PROVIDER) private readonly llm: LlmProvider) {}

  async chat(dto: ChatRequestDto) {
    const started = Date.now();
    const result = await this.llm.chat({
      messages: dto.messages,
      temperature: dto.temperature,
      maxTokens: dto.maxTokens,
    });

    return {
      // ULID = sortable unique id (timestamp prefix) — nice for logs.
      id: `chat_${ulid()}`,
      provider: this.llm.name,
      model: this.llm.model,
      content: result.content,
      usage: result.usage,
      latencyMs: Date.now() - started, // always measure LLM latency
    };
  }

  /**
   * Streaming variant. Returns metadata for the `start` event plus the
   * provider's async iterable. HTTP/SSE details stay in the controller.
   */
  stream(dto: ChatRequestDto, signal: AbortSignal) {
    const meta = { id: `chat_${ulid()}`, provider: this.llm.name, model: this.llm.model };
    const chunks: AsyncIterable<StreamChunk> = this.llm.stream({
      messages: dto.messages,
      temperature: dto.temperature,
      maxTokens: dto.maxTokens,
      signal, // abort => provider cancels the upstream HTTP request
    });
    return { meta, chunks };
  }
}
