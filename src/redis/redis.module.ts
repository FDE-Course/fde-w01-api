import { Global, Inject, Logger, Module, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import type { Env } from '../config/env.schema';

/** DI token for the shared ioredis client: `@Inject(REDIS) redis: Redis`. */
export const REDIS = Symbol('REDIS');

/**
 * ONE Redis client for the whole app (ioredis multiplexes commands over a
 * single connection — no pool needed).
 *
 * `enableOfflineQueue: false`: if Redis is down, commands FAIL IMMEDIATELY
 * instead of queueing in memory until it comes back. A request that depends
 * on Redis should get a fast 503, not hang (see RateLimitGuard).
 */
async function createRedis(config: ConfigService<Env, true>): Promise<Redis> {
  const redis = new Redis(config.get('REDIS_URL', { infer: true }), {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
  });
  await redis.connect(); // fail fast at boot if Redis is unreachable
  new Logger('Redis').log('redis: connected');
  return redis;
}

@Global()
@Module({
  providers: [{ provide: REDIS, useFactory: createRedis, inject: [ConfigService] }],
  exports: [REDIS],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** LIFECYCLE: close the connection on shutdown so the process can exit cleanly. */
  async onModuleDestroy(): Promise<void> {
    // quit() = polite QUIT command; if the connection is already gone, just drop it.
    await this.redis.quit().catch(() => this.redis.disconnect());
  }
}
