import { Inject, Injectable } from '@nestjs/common';
import { newId } from '../common/ids';
import { LLM_PROVIDER, type LlmProvider, type StreamChunk } from '../llm/llm-provider.interface';
import { CompletionService } from './completion.service';
import type { ChatRequestDto } from './dto/chat-request.dto';
import type { StreamOutcome } from './sse-stream';

/**
 * The stateless Day 2 chat use-case. Notice what is NOT here: no `import OpenAI`,
 * no `import Anthropic`, no `if (provider === 'groq')`. We depend on the
 * LlmProvider ABSTRACTION; DI hands us whichever adapter the env selected.
 */
@Injectable()
export class ChatService {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    private readonly completion: CompletionService,
  ) {}

  /** Returns the response body + whether it came from the cache (for `X-Cache`). */
  async chat(dto: ChatRequestDto, userId: string) {
    const result = await this.completion.complete({ ...dto, userId });
    const body = {
      // ULID = sortable unique id (timestamp prefix) — nice for logs.
      id: `chat_${newId()}`,
      provider: result.provider,
      model: result.model,
      content: result.content,
      usage: result.usage,
      latencyMs: result.latencyMs,
    };
    return { body, cached: result.cached };
  }

  /** Metadata for the `start` event — HTTP/SSE details stay in the controller. */
  // (sent before the first token, so it names the primary even if the fallback answers)
  streamMeta() {
    return { id: `chat_${newId()}`, provider: this.llm.name, model: this.llm.model };
  }

  /** Opens the provider stream; `signal` abort => provider cancels the upstream request. */
  openStream(dto: ChatRequestDto, signal: AbortSignal): AsyncIterable<StreamChunk> {
    return this.llm.stream({ ...dto, signal });
  }

  async recordStream(dto: ChatRequestDto, userId: string, outcome: StreamOutcome) {
    await this.completion.recordStream({ request: dto, userId }, outcome);
  }
}
