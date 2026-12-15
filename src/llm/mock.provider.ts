import { setTimeout as sleep } from 'node:timers/promises';
import type { ChatParams, ChatResult, LlmProvider, StreamChunk } from './llm-provider.interface';

/**
 * Offline provider: no network, no API key, deterministic output.
 *
 * Why it exists:
 *  1. The repo runs on a fresh clone with zero setup (it is the default).
 *  2. Tests are fast and free.
 *  3. Instructor's fallback when the conference Wi-Fi dies mid-demo.
 *
 * It is a "fake" implementation of the same LlmProvider interface — proof that
 * the rest of the app truly does not care which provider is behind the token.
 */
export class MockProvider implements LlmProvider {
  readonly name = 'mock';
  readonly model = 'mock-1';

  // Delay between streamed words — slow enough to SEE streaming in curl.
  constructor(private readonly delayMs = 60) {}

  async chat(params: ChatParams): Promise<ChatResult> {
    const content = this.answerFor(params);
    return { content, usage: this.usageFor(params, content) };
  }

  // `async *` = async generator: we can `await` inside AND `yield` values out.
  async *stream(params: ChatParams): AsyncIterable<StreamChunk> {
    const content = this.answerFor(params);
    const words = content.split(' ');
    for (let i = 0; i < words.length; i++) {
      // Respect cancellation: if the client went away, stop producing tokens.
      // A real provider would close its upstream HTTP connection here.
      if (params.signal?.aborted) return;
      try {
        // Passing the signal makes the sleep itself reject as soon as we abort,
        // instead of finishing the 60 ms first.
        await sleep(this.delayMs, undefined, { signal: params.signal });
      } catch {
        return; // aborted while sleeping
      }
      yield { type: 'token', text: i === 0 ? words[i] : ` ${words[i]}` };
    }
    yield { type: 'done', usage: this.usageFor(params, content) };
  }

  private answerFor(params: ChatParams): string {
    // Find the most recent user message (iterate from the end).
    const lastUser = [...params.messages].reverse().find((m) => m.role === 'user');
    return `This is a mock answer to: ${lastUser?.content ?? '(nothing)'}`;
  }

  // Fake "token" counts: ~1 token per word is close enough for a demo.
  private usageFor(params: ChatParams, content: string) {
    const inputTokens = params.messages.reduce((n, m) => n + m.content.split(/\s+/).length, 0);
    return { inputTokens, outputTokens: content.split(' ').length };
  }
}
