import { setTimeout as sleep } from 'node:timers/promises';
import type {
  ChatParams,
  ChatResult,
  ExtractParams,
  ExtractResult,
  LlmProvider,
  StreamChunk,
} from './llm-provider.interface';
import { UpstreamError } from './upstream.error';

/** A fixed, VALID invoice (math checks out) — what the mock 'extracts' from any text. */
export const MOCK_INVOICE = {
  invoiceNumber: 'INV-2026-0042',
  vendorName: 'Acme Supplies Pvt Ltd',
  invoiceDate: '2026-12-01',
  currency: 'INR',
  lineItems: [
    { description: 'A4 paper (ream)', quantity: 10, unitPrice: 250 },
    { description: 'Stapler', quantity: 2, unitPrice: 400 },
  ],
  subtotal: 3300,
  tax: 594,
  total: 3894,
};

/** A fixed, VALID triage result: the mock's answer to every support email. */
export const MOCK_TRIAGE = {
  category: 'order_status',
  priority: 'normal',
  orderId: 'KK-12345',
  language: 'en',
  summary: 'Customer asks where their order is.',
};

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
  // failMode (MOCK_FAIL_MODE) breaks the mock on purpose, to demo the fallback model.
  constructor(
    private readonly delayMs = 60,
    private readonly failMode?: 'error' | 'invalid_json',
  ) {}

  async chat(params: ChatParams): Promise<ChatResult> {
    this.failIfAsked();
    const content = this.answerFor(params);
    return { content, usage: this.usageFor(params, content) };
  }

  // `async *` = async generator: we can `await` inside AND `yield` values out.
  async *stream(params: ChatParams): AsyncIterable<StreamChunk> {
    this.failIfAsked();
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

  // Same answer whatever the method: the mock has no API quirks to adapt to.
  async extract(params: ExtractParams): Promise<ExtractResult> {
    this.failIfAsked();
    const answer = JSON.stringify(params.schema.name === 'triage' ? MOCK_TRIAGE : MOCK_INVOICE);
    const raw = this.failMode === 'invalid_json' ? answer.slice(0, -10) : answer; // cut off
    const inputTokens = params.messages.reduce((n, m) => n + m.content.split(/\s+/).length, 0);
    return { raw, usage: { inputTokens, outputTokens: Math.round(raw.length / 4) } }; // ~4 chars/token
  }

  /** Looks like a real outage: 503, so it is retried first and then falls back. */
  private failIfAsked(): void {
    if (this.failMode === 'error') {
      throw new UpstreamError('upstream_error', this.name, { status: 503 });
    }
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
