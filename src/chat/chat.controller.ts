import {
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequireScopes } from '../auth/scopes.decorator';
import { ScopesGuard } from '../auth/scopes.guard';
import type { Env } from '../config/env.schema';
import { ChatService } from './chat.service';
import { ChatRequestDto } from './dto/chat-request.dto';
import { startSse, writeSseEvent } from './sse';
import { UpstreamErrorFilter } from './upstream-error.filter';

const HEARTBEAT_MS = 15_000;

/**
 * Controllers are thin: HTTP in → call a service → HTTP out.
 * @UseGuards on the CLASS applies to every route; guards run in order:
 * first "who are you?" (JwtAuthGuard), then "may you?" (ScopesGuard).
 */
@Controller('chat')
@UseGuards(JwtAuthGuard, ScopesGuard)
@UseFilters(UpstreamErrorFilter) // LLM failures → 504 / 429 / 502
export class ChatController {
  private readonly logger = new Logger(ChatController.name);

  constructor(
    private readonly chatService: ChatService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Post()
  @HttpCode(200)
  @RequireScopes('chat:write')
  async chat(@Body() dto: ChatRequestDto) {
    // Here: token verified, scope checked, body validated + defaults filled.
    return this.chatService.chat(dto);
  }

  /**
   * POST /chat/stream — Server-Sent Events over a POST.
   *
   * Why raw `@Res()` and not Nest's `@Sse()` decorator? `@Sse()` only supports
   * GET, and the browser's `EventSource` API can neither send a POST body nor
   * an `Authorization` header. Real chat UIs therefore stream over
   * `fetch()` + `ReadableStream` (see public/stream.html) — and we write the
   * SSE bytes ourselves. With @Res(), WE own the response: Nest won't send it.
   */
  @Post('stream')
  @RequireScopes('chat:write')
  async stream(@Body() dto: ChatRequestDto, @Res() res: Response): Promise<void> {
    const started = Date.now();
    const controller = new AbortController();
    let abortReason: 'client_disconnect' | 'timeout' | undefined;
    let tokens = 0;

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
    const timeoutMs = this.config.get('LLM_TIMEOUT_MS', { infer: true });
    const timeout = setTimeout(() => {
      abortReason ??= 'timeout';
      controller.abort();
    }, timeoutMs);

    startSse(res);

    // 3) HEARTBEAT — proxies/load balancers close connections idle for ~30-60 s.
    // An SSE comment line every 15 s keeps it alive; clients ignore comments.
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);

    try {
      const { meta, chunks } = this.chatService.stream(dto, controller.signal);
      await writeSseEvent(res, 'start', meta, controller.signal);

      for await (const chunk of chunks) {
        if (controller.signal.aborted) break;
        if (chunk.type === 'token') {
          tokens++;
          // 2) BACKPRESSURE — awaits 'drain' if the client reads slowly.
          await writeSseEvent(res, 'token', { text: chunk.text }, controller.signal);
        } else {
          await writeSseEvent(
            res,
            'done',
            { usage: chunk.usage, latencyMs: Date.now() - started },
            controller.signal,
          );
        }
      }
    } catch (err) {
      // Mid-stream errors can't change the status code (200 was already sent),
      // so we report them IN the stream as an `error` event.
      if (!abortReason) {
        this.logger.warn(`stream failed: ${(err as Error).message}`);
        res.write(`event: error\ndata: ${JSON.stringify({ error: 'upstream_error' })}\n\n`);
      }
    } finally {
      // `finally` runs on success, error AND abort — the one place to clean up.
      clearInterval(heartbeat);
      clearTimeout(timeout);
      if (abortReason === 'client_disconnect') {
        this.logger.log(`client disconnected — aborted upstream after ${tokens} tokens`);
      } else if (abortReason === 'timeout' && !res.writableEnded) {
        res.write(`event: error\ndata: ${JSON.stringify({ error: 'upstream_timeout' })}\n\n`);
      }
      if (!res.writableEnded) res.end();
    }
  }
}
