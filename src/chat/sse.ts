import { once } from 'node:events';
import type { Response } from 'express';

/**
 * Server-Sent Events wire format — plain text, one event per block:
 *
 *   event: token\n
 *   data: {"text":"Hel"}\n
 *   \n                      <- blank line = "end of this event"
 *
 * Lines starting with ":" are comments (we use them for heartbeats).
 */
export function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Write one SSE event, respecting BACKPRESSURE.
 *
 * `res.write()` returns false when the socket's send buffer is full — i.e. the
 * client is reading slower than the LLM is producing (mobile network, a
 * paused tab, a slow proxy). If we IGNORE that and keep writing, Node keeps
 * queueing the bytes in memory. With many slow clients that queue grows until
 * the process runs out of memory.
 *
 * The fix: when write() says "full", wait for the 'drain' event before writing
 * more. Because we `await` this inside the `for await` loop over the LLM
 * stream, we also stop PULLING tokens from the provider — the slowness
 * propagates all the way upstream. That is backpressure.
 *
 * `signal`: if the client disconnects, 'drain' never fires; aborting the
 * signal makes `once()` reject so we don't wait forever.
 */
export async function writeSseEvent(
  res: Response,
  event: string,
  data: unknown,
  signal?: AbortSignal,
): Promise<void> {
  const ok = res.write(formatSseEvent(event, data));
  if (!ok) {
    await once(res, 'drain', { signal });
  }
}

/** Standard headers for an SSE response. */
export function startSse(res: Response): void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform'); // no-transform: proxies must not gzip/buffer
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // tells nginx not to buffer the stream
  // Send the headers NOW (normally Node waits for the first body write).
  // The client learns immediately that the stream is open.
  res.flushHeaders();
}
