import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import { createHash } from 'node:crypto';
import { stableStringify } from '../common/stable-json';
import type { Env } from '../config/env.schema';
import { REDIS } from '../redis/redis.module';
import type { ChatMessage } from './llm-provider.interface';

export interface CacheKeyParts {
  provider: string;
  model: string;
  messages: ChatMessage[] | string;
  temperature: number;
  maxTokens: number;
  schemaName?: string; // extract(): which output schema/method
}

/**
 * LLM RESPONSE CACHE — identical request in, stored answer out: 0 ms, $0.
 *
 * Key = "llmcache:" + SHA-256 of the request (stable JSON, keys sorted).
 * Hashing keeps keys short and keeps prompt text out of `KEYS *` listings.
 *
 * ONLY when temperature === 0, and never for streams.
 * At temperature > 0 the user expects a fresh answer; caching it changes
 * product behaviour.
 *
 * A cache is an optimisation, so it FAILS OPEN: if Redis errors, we log and
 * call the LLM as if it were a miss.
 */
@Injectable()
export class LlmCache {
  private readonly logger = new Logger(LlmCache.name);
  private readonly ttlSec: number;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    config: ConfigService<Env, true>,
  ) {
    this.ttlSec = config.get('CACHE_TTL_SEC', { infer: true });
  }

  static isCacheable(temperature: number): boolean {
    return temperature === 0;
  }

  key(parts: CacheKeyParts): string {
    return 'llmcache:' + createHash('sha256').update(stableStringify(parts)).digest('hex');
  }

  async get<T>(key: string): Promise<T | undefined> {
    try {
      const raw = await this.redis.get(key);
      return raw ? (JSON.parse(raw) as T) : undefined;
    } catch (err) {
      this.logger.warn(`cache get failed (treated as miss): ${(err as Error).message}`);
      return undefined;
    }
  }

  async set(key: string, value: unknown): Promise<void> {
    try {
      await this.redis.set(key, JSON.stringify(value), 'EX', this.ttlSec);
    } catch (err) {
      this.logger.warn(`cache set failed: ${(err as Error).message}`);
    }
  }
}
