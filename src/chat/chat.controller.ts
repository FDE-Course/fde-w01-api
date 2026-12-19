import {
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
  Res,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequireScopes } from '../auth/scopes.decorator';
import { ScopesGuard } from '../auth/scopes.guard';
import type { Env } from '../config/env.schema';
import { IdempotencyInterceptor } from '../idempotency/idempotency.interceptor';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { ChatService } from './chat.service';
import { ChatRequestDto } from './dto/chat-request.dto';
import { pipeLlmStreamToSse } from './sse-stream';
import { UpstreamErrorFilter } from './upstream-error.filter';

/**
 * Controllers are thin: HTTP in → call a service → HTTP out.
 * @UseGuards on the CLASS applies to every route; guards run in order:
 * "who are you?" (JwtAuthGuard) → "may you?" (ScopesGuard) → "not too often" (RateLimitGuard).
 */
@Controller('chat')
@UseGuards(JwtAuthGuard, ScopesGuard, RateLimitGuard)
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
  @UseInterceptors(IdempotencyInterceptor) // honours an `Idempotency-Key` header
  async chat(
    @Body() dto: ChatRequestDto,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response, // passthrough: set a header, Nest still sends the body
  ) {
    // Here: token verified, scope checked, rate limit taken, body validated + defaults filled.
    const { body, cached } = await this.chatService.chat(dto, user.id);
    res.setHeader('X-Cache', cached ? 'HIT' : 'MISS');
    return body;
  }

  /**
   * POST /chat/stream — Server-Sent Events over a POST.
   *
   * Why raw `@Res()` and not Nest's `@Sse()` decorator? `@Sse()` only supports
   * GET, and the browser's `EventSource` API can neither send a POST body nor
   * an `Authorization` header. Real chat UIs therefore stream over
   * `fetch()` + `ReadableStream` (see public/stream.html) — and we write the
   * SSE bytes ourselves (src/chat/sse-stream.ts). With @Res(), WE own the
   * response: Nest won't send it.
   */
  @Post('stream')
  @RequireScopes('chat:write')
  async stream(
    @Body() dto: ChatRequestDto,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    const outcome = await pipeLlmStreamToSse(res, {
      meta: this.chatService.streamMeta(),
      open: (signal) => this.chatService.openStream(dto, signal),
      timeoutMs: this.config.get('LLM_TIMEOUT_MS', { infer: true }),
      logger: this.logger,
    });
    await this.chatService.recordStream(dto, user.id, outcome);
  }
}
