import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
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
import { pipeLlmStreamToSse } from '../chat/sse-stream';
import { UpstreamErrorFilter } from '../chat/upstream-error.filter';
import type { Env } from '../config/env.schema';
import { IdempotencyInterceptor } from '../idempotency/idempotency.interceptor';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { ConversationsService } from './conversations.service';
import {
  ConversationChatDto,
  CreateConversationDto,
  ListConversationsDto,
} from './dto/conversation.dto';

/** Multi-turn conversations. Reading needs chat:read; anything that writes needs chat:write. */
@Controller('conversations')
@UseGuards(JwtAuthGuard, ScopesGuard)
@UseFilters(UpstreamErrorFilter)
export class ConversationsController {
  private readonly logger = new Logger(ConversationsController.name);

  constructor(
    private readonly conversations: ConversationsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Post()
  @RequireScopes('chat:write')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateConversationDto) {
    return this.conversations.create(user.id, dto.title); // 201 Created (Nest's POST default)
  }

  @Get()
  @RequireScopes('chat:read')
  list(@CurrentUser() user: AuthUser, @Query() query: ListConversationsDto) {
    return this.conversations.list(user.id, query);
  }

  @Get(':id/messages')
  @RequireScopes('chat:read')
  messages(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.conversations.messages(user.id, id);
  }

  // Method-level guards run AFTER the class-level ones (auth → scopes → rate limit).
  @Post(':id/chat')
  @HttpCode(200)
  @RequireScopes('chat:write')
  @UseGuards(RateLimitGuard)
  @UseInterceptors(IdempotencyInterceptor)
  async chat(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ConversationChatDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { body, cached } = await this.conversations.chat(user.id, id, dto);
    res.setHeader('X-Cache', cached ? 'HIT' : 'MISS');
    return body;
  }

  /** Same Day 2 SSE protocol; the assistant message is saved once, at the end. */
  @Post(':id/chat/stream')
  @RequireScopes('chat:write')
  @UseGuards(RateLimitGuard)
  async stream(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ConversationChatDto,
    @Res() res: Response,
  ): Promise<void> {
    // 404 / validation happen HERE, before any SSE byte is written.
    const turn = await this.conversations.startTurn(user.id, id, dto.content);
    const outcome = await pipeLlmStreamToSse(res, {
      meta: this.conversations.streamMeta(id, turn.userMessageId),
      open: (signal) => this.conversations.openStream(turn.messages, dto, signal),
      timeoutMs: this.config.get('LLM_TIMEOUT_MS', { infer: true }),
      logger: this.logger,
    });
    await this.conversations.finishStream(
      user.id,
      id,
      { ...dto, messages: turn.messages },
      outcome,
    );
  }
}
