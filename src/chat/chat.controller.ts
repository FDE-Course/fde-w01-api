import { Body, Controller, HttpCode, Post, UseFilters, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequireScopes } from '../auth/scopes.decorator';
import { ScopesGuard } from '../auth/scopes.guard';
import { ChatService } from './chat.service';
import { ChatRequestDto } from './dto/chat-request.dto';
import { UpstreamErrorFilter } from './upstream-error.filter';

/**
 * Controllers are thin: HTTP in → call a service → HTTP out.
 *
 * @UseGuards on the CLASS applies to every route. Guards run in order:
 * first "who are you?" (JwtAuthGuard), then "may you?" (ScopesGuard).
 */
@Controller('chat')
@UseGuards(JwtAuthGuard, ScopesGuard)
@UseFilters(UpstreamErrorFilter) // LLM failures → 504 / 429 / 502
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Post()
  @HttpCode(200)
  @RequireScopes('chat:write')
  async chat(@Body() dto: ChatRequestDto, @CurrentUser() _user: AuthUser) {
    // By the time we get here: token verified, scope checked, body validated
    // (and defaults filled in) by the global Zod pipe. Just do the work.
    return this.chatService.chat(dto);
  }
}
