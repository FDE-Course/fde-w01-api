import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Res,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequireScopes } from '../auth/scopes.decorator';
import { ScopesGuard } from '../auth/scopes.guard';
import { UpstreamErrorFilter } from '../chat/upstream-error.filter';
import { IdempotencyInterceptor } from '../idempotency/idempotency.interceptor';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { TriageRequestDto } from './triage.dto';
import { TriageService } from './triage.service';

/** POST /triage — support email in, validated labels out. */
@Controller('triage')
@UseGuards(JwtAuthGuard, ScopesGuard)
@UseFilters(UpstreamErrorFilter)
export class TriageController {
  constructor(private readonly triageService: TriageService) {}

  /** The prompt versions a client may ask for (the console's version picker). */
  @Get('versions')
  @RequireScopes('chat:read')
  versions() {
    return this.triageService.versions();
  }

  @Post()
  @HttpCode(200)
  @RequireScopes('chat:write')
  @UseGuards(RateLimitGuard) // only the route that costs money
  @UseInterceptors(IdempotencyInterceptor)
  async triage(
    @Body() dto: TriageRequestDto,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { body, cached } = await this.triageService.triage(dto.email, {
      promptVersion: dto.promptVersion,
      userId: user.id,
    });
    res.setHeader('X-Cache', cached ? 'HIT' : 'MISS');
    return body;
  }
}
