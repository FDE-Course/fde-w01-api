import {
  Body,
  Controller,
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
import { ExtractRequestDto } from './extract.dto';
import { ExtractService } from './extract.service';

/** POST /extract — invoice text in, validated JSON out. */
@Controller('extract')
@UseGuards(JwtAuthGuard, ScopesGuard, RateLimitGuard)
@UseFilters(UpstreamErrorFilter)
export class ExtractController {
  constructor(private readonly extractService: ExtractService) {}

  @Post()
  @HttpCode(200)
  @RequireScopes('chat:write')
  @UseInterceptors(IdempotencyInterceptor)
  async extract(
    @Body() dto: ExtractRequestDto,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { body, cached } = await this.extractService.extract(dto.text, dto.method, {
      userId: user.id,
    });
    res.setHeader('X-Cache', cached ? 'HIT' : 'MISS');
    return body;
  }
}
