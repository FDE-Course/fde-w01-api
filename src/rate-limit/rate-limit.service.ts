import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env.schema';
import { REDIS } from '../redis/redis.module';
import { TOKEN_BUCKET_LUA } from './token-bucket.lua';

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number; // only meaningful when !allowed
}

type WithBucket = Redis & {
  takeToken(key: string, capacity: number, rate: number, ttl: number): Promise<number[]>;
};

/** Per-user token bucket (see token-bucket.lua.ts). Throws if Redis is unreachable. */
@Injectable()
export class RateLimitService {
  private readonly redis: WithBucket;
  private readonly capacity: number;
  private readonly rate: number;

  constructor(@Inject(REDIS) redis: Redis, config: ConfigService<Env, true>) {
    redis.defineCommand('takeToken', { numberOfKeys: 1, lua: TOKEN_BUCKET_LUA });
    this.redis = redis as WithBucket;
    this.capacity = config.get('RATE_LIMIT_CAPACITY', { infer: true });
    this.rate = config.get('RATE_LIMIT_REFILL_PER_SEC', { infer: true });
  }

  async take(userId: string): Promise<RateLimitDecision> {
    // Keep an idle bucket only as long as it takes to refill completely.
    const ttl = Math.ceil(this.capacity / this.rate) + 1;
    const [allowed, remaining, retryAfterSec] = await this.redis.takeToken(
      `rl:${userId}`,
      this.capacity,
      this.rate,
      ttl,
    );
    return { allowed: allowed === 1, limit: this.capacity, remaining, retryAfterSec };
  }
}
