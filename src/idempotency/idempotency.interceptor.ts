import {
  BadRequestException,
  type CallHandler,
  ConflictException,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import type { Redis } from 'ioredis';
import { catchError, from, mergeMap, type Observable, of, switchMap, throwError } from 'rxjs';
import type { AuthenticatedRequest } from '../auth/auth-user';
import { DependencyUnavailableException } from '../common/dependency-unavailable';
import type { Env } from '../config/env.schema';
import { REDIS } from '../redis/redis.module';

interface StoredResponse {
  status: number;
  body: unknown;
}

/**
 * IDEMPOTENCY KEYS (the Stripe pattern). Retries from mobile clients and load
 * balancers must not create duplicate messages or double-charge tokens: a
 * phone on a train sends POST /chat, the response is lost, the app retries.
 * With `Idempotency-Key: <uuid>` the retry gets the ORIGINAL response back.
 *
 *   idem:{userId}:{key} = "pending"            while the first request runs
 *                       = {status, body} JSON  once it succeeded (replayed)
 *                       (deleted on error, so the client may retry)
 *
 * An INTERCEPTOR wraps the handler: code before AND after it runs. Guards have
 * already run, so req.user is set; the key is scoped per user.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly ttlSec: number;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly reflector: Reflector,
    config: ConfigService<Env, true>,
  ) {
    this.ttlSec = config.get('IDEMPOTENCY_TTL_SEC', { infer: true });
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const res = context.switchToHttp().getResponse<Response>();
    const key = req.header('idempotency-key');
    if (key === undefined) return next.handle(); // opt-in: no header, no idempotency
    if (key.length < 1 || key.length > 200) {
      throw new BadRequestException({ error: 'invalid_idempotency_key' });
    }

    const redisKey = `idem:${req.user!.id}:${key}`;
    // The status Nest WILL send (it's applied after interceptors run).
    const status =
      this.reflector.get<number>(HTTP_CODE_METADATA, context.getHandler()) ??
      (req.method === 'POST' ? 201 : 200);

    return from(this.claim(redisKey)).pipe(
      switchMap((existing) => {
        if (existing === null) {
          // We own the key: run the handler, store the result BEFORE answering,
          // so an immediate retry is replayed instead of seeing "pending".
          return next.handle().pipe(
            mergeMap(async (body: unknown) => {
              await this.redis.set(redisKey, JSON.stringify({ status, body }), 'EX', this.ttlSec);
              return body;
            }),
            catchError((err: unknown) =>
              from(this.redis.del(redisKey).catch(() => 0)).pipe(
                switchMap(() => throwError(() => err)),
              ),
            ),
          );
        }
        if (existing === 'pending') {
          throw new ConflictException({ error: 'request_in_progress' });
        }
        const stored = JSON.parse(existing) as StoredResponse;
        res.status(stored.status).setHeader('Idempotent-Replayed', 'true');
        return of(stored.body);
      }),
    );
  }

  /**
   * SET ... NX = "set only if Not eXists" — an atomic claim. Two concurrent
   * requests with the same key: exactly one gets OK, the other gets null.
   * Returns null if WE claimed it, otherwise the existing value.
   */
  private async claim(redisKey: string): Promise<string | null> {
    try {
      const ok = await this.redis.set(redisKey, 'pending', 'EX', this.ttlSec, 'NX');
      if (ok === 'OK') return null;
      return (await this.redis.get(redisKey)) ?? 'pending'; // expired in between: treat as busy
    } catch {
      throw new DependencyUnavailableException('redis');
    }
  }
}
