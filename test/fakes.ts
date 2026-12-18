import type { ChatParams, ChatResult, StreamChunk } from '../src/llm/llm-provider.interface';
import { MockProvider } from '../src/llm/mock.provider';
import { UpstreamError } from '../src/llm/upstream.error';

export const http429 = () =>
  new UpstreamError('rate_limited', 'mock', { status: 429, retryAfter: '0' });
export const http400 = () => new UpstreamError('upstream_error', 'mock', { status: 400 });
export const http503 = () => new UpstreamError('upstream_error', 'mock', { status: 503 });

/**
 * A provider that fails on purpose. `failures` is a queue: each call takes the
 * next error and throws it; once the queue is empty, it behaves like the mock.
 */
export class FlakyProvider extends MockProvider {
  calls = 0;
  constructor(
    public failures: UpstreamError[] = [],
    private readonly failAfterFirstToken = false,
  ) {
    super(0);
  }

  override async chat(params: ChatParams): Promise<ChatResult> {
    this.calls++;
    const err = this.failures.shift();
    if (err) throw err;
    return super.chat(params);
  }

  override async *stream(params: ChatParams): AsyncIterable<StreamChunk> {
    this.calls++;
    const err = this.failures.shift();
    if (err && !this.failAfterFirstToken) throw err;
    if (err) {
      yield { type: 'token', text: 'Hel' }; // the client has now SEEN text...
      throw err; // ...and then the provider dies
    }
    yield* super.stream(params);
  }
}
