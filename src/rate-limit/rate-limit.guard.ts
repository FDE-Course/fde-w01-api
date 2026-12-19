import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../auth/auth-user';
import { DependencyUnavailableException } from '../common/dependency-unavailable';
import { RateLimitService } from './rate-limit.service';

/**
 * Rate limiting per USER (not per IP: many users share one office IP, and an
 * attacker has many IPs). Must run AFTER JwtAuthGuard, which sets req.user:
 *   @UseGuards(JwtAuthGuard, ScopesGuard, RateLimitGuard)
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RateLimitGuard.name);

  constructor(private readonly limiter: RateLimitService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const res = context.switchToHttp().getResponse<Response>();

    let decision;
    try {
      decision = await this.limiter.take(req.user!.id);
    } catch (err) {
      // FAIL CLOSED: if Redis is down we can't count requests, so we refuse
      // them (503) rather than let unlimited traffic through to a PAID LLM.
      // (A free, cheap endpoint might choose to fail OPEN instead — it's a
      // product decision. For LLM spend, closed is the safe default.)
      this.logger.warn(`rate limiter unavailable: ${(err as Error).message}`);
      throw new DependencyUnavailableException('redis');
    }

    // IETF RateLimit headers: let well-behaved clients slow down BEFORE a 429.
    res.setHeader('RateLimit-Limit', String(decision.limit));
    res.setHeader('RateLimit-Remaining', String(decision.remaining));
    if (decision.allowed) return true;

    res.setHeader('Retry-After', String(decision.retryAfterSec)); // seconds until 1 token
    throw new HttpException({ error: 'rate_limited' }, HttpStatus.TOO_MANY_REQUESTS);
  }
}
