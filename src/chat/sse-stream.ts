import type { Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { ModelRef, StreamChunk } from '../llm/llm-provider.interface';
import { startSse, writeSseEvent } from './sse';

const HEARTBEAT_MS = 15_000;

type Usage = { inputTokens: number; outputTokens: number };

export interface StreamOutcome {
  status: 'ok' | 'error' | 'aborted';
  text: string; // everything sent to the client so far (for partial saves)
  tokens: number;
  usage?: Usage;
  cachedInputTokens?: number | null; // logged only, not part of the SSE protocol
  fallback?: ModelRef; // set when the fallback model answered
  error?: string;
  attempts: number; // from ResilientLlmProvider
  latencyMs: number;
}

export interface SseStreamOptions {
  meta: Record<string, unknown>; // payload of the `start` event
  open: (signal: AbortSignal) => AsyncIterable<StreamChunk>; // starts the LLM stream
  timeoutMs: number;
  logger: Logger;
}

/**
 * Pipes an LLM token stream into an SSE response. Shared by `POST /chat/stream`
 * and `POST /conversations/:id/chat/stream`. The four Day 2 concerns live here:
 * client disconnect, backpressure, heartbeat, timeout. Never throws: the
 * caller gets an OUTCOME to log / persist.
 */
export async function pipeLlmStreamToSse(
  res: Response,
  opts: SseStreamOptions,
): Promise<StreamOutcome> {
  const started = Date.now();
  const controller = new AbortController();
  let abortReason: 'client_disconnect' | 'timeout' | undefined;
  const out: Omit<StreamOutcome, 'latencyMs'> = { status: 'ok', text: '', tokens: 0, attempts: 1 };

  // 1) CLIENT DISCONNECT — Ctrl-C in curl, Stop button, closed tab.
  // We listen on `res`, not `req`: in modern Node, `req` emits 'close' as
  // soon as the request BODY has been read (express.json already did that),
  // so it can't tell us the client left. `res` 'close' before we called
  // res.end() means the connection died mid-stream.
  res.on('close', () => {
    if (!res.writableFinished) {
      abortReason ??= 'client_disconnect';
      controller.abort(); // cancels the upstream LLM request: stop paying for tokens
    }
  });

  // 4) TIMEOUT — never let a stuck upstream hold a connection forever.
  const timeout = setTimeout(() => {
    abortReason ??= 'timeout';
    controller.abort();
  }, opts.timeoutMs);

  startSse(res);

  // 3) HEARTBEAT — proxies/load balancers close connections idle for ~30-60 s.
  // An SSE comment line every 15 s keeps it alive; clients ignore comments.
  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);

  try {
    const chunks = opts.open(controller.signal);
    await writeSseEvent(res, 'start', opts.meta, controller.signal);

    for await (const chunk of chunks) {
      if (controller.signal.aborted) break;
      if (chunk.type === 'token') {
        out.tokens++;
        out.text += chunk.text;
        // 2) BACKPRESSURE — awaits 'drain' if the client reads slowly.
        await writeSseEvent(res, 'token', { text: chunk.text }, controller.signal);
      } else {
        out.usage = chunk.usage;
        out.cachedInputTokens = chunk.cachedInputTokens;
        out.fallback = chunk.fallback;
        out.attempts = chunk.attempts ?? 1;
        const done = { usage: chunk.usage, latencyMs: Date.now() - started };
        await writeSseEvent(res, 'done', done, controller.signal);
      }
    }
  } catch (err) {
    // Mid-stream errors can't change the status code (200 was already sent),
    // so we report them IN the stream as an `error` event.
    out.attempts = (err as { attempts?: number }).attempts ?? out.attempts;
    if (!abortReason) {
      opts.logger.warn(`stream failed: ${(err as Error).message}`);
      out.status = 'error';
      out.error = (err as Error).message;
      res.write(`event: error\ndata: ${JSON.stringify({ error: 'upstream_error' })}\n\n`);
    }
  } finally {
    // `finally` runs on success, error AND abort — the one place to clean up.
    clearInterval(heartbeat);
    clearTimeout(timeout);
    if (abortReason === 'client_disconnect') {
      out.status = 'aborted';
      opts.logger.log(`client disconnected — aborted upstream after ${out.tokens} tokens`);
    } else if (abortReason === 'timeout') {
      out.status = 'error';
      out.error = 'upstream_timeout';
      if (!res.writableEnded) {
        res.write(`event: error\ndata: ${JSON.stringify({ error: 'upstream_timeout' })}\n\n`);
      }
    }
    if (!res.writableEnded) res.end();
  }
  return { ...out, latencyMs: Date.now() - started };
}
