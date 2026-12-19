import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { DependencyUnavailableException } from '../common/dependency-unavailable';
import { REDIS } from '../redis/redis.module';

export type ConsumeResult =
  { status: 'ok'; userId: string } | { status: 'missing' | 'revoked' | 'reused' };

/**
 * Atomic "check + mark used" for a refresh token, in ONE Lua script.
 *
 * Why not HGET, then HSET from Node? THE RACE: two parallel refreshes with the
 * same token (a double-click, or an attacker racing the real user) both HGET
 * `used=0`, both pass, both HSET `used=1` → two valid token pairs from one
 * single-use token. Redis runs a Lua script atomically — nothing else
 * executes in between — so exactly one caller can win.
 *
 * KEYS[1] = refresh:{jti}   KEYS[2] = family:{family}:revoked   ARGV[1] = TTL seconds
 */
const CONSUME_LUA = `
if redis.call('EXISTS', KEYS[2]) == 1 then return {'revoked'} end
local used = redis.call('HGET', KEYS[1], 'used')
if not used then return {'missing'} end
if used == '1' then
  redis.call('SET', KEYS[2], '1', 'EX', ARGV[1])  -- reuse => revoke the whole family
  return {'reused'}
end
redis.call('HSET', KEYS[1], 'used', '1')
return {'ok', redis.call('HGET', KEYS[1], 'userId')}
`;

type WithConsume = Redis & {
  consumeRefresh(jtiKey: string, familyKey: string, ttl: number): Promise<string[]>;
};

/**
 * Refresh-token store in Redis (replaces Day 2's in-memory Map):
 *   refresh:{jti}            hash { userId, family, used }   EXPIRE = refresh TTL
 *   family:{family}:revoked  "1"                             EXPIRE = refresh TTL
 * TTLs mean Redis cleans up expired tokens by itself — the Map grew forever.
 * And every API instance now sees the same tokens.
 */
@Injectable()
export class RefreshTokenStore {
  private readonly redis: WithConsume;

  constructor(@Inject(REDIS) redis: Redis) {
    // defineCommand: ioredis sends the script once (EVALSHA afterwards) and
    // gives us a typed-ish method on the client.
    redis.defineCommand('consumeRefresh', { numberOfKeys: 2, lua: CONSUME_LUA });
    this.redis = redis as WithConsume;
  }

  async save(jti: string, record: { userId: string; family: string }, ttlSec: number) {
    await this.guard(() =>
      this.redis
        .multi()
        .hset(`refresh:${jti}`, { ...record, used: '0' })
        .expire(`refresh:${jti}`, ttlSec)
        .exec(),
    );
  }

  async consume(jti: string, family: string, ttlSec: number): Promise<ConsumeResult> {
    const [status, userId] = await this.guard(() =>
      this.redis.consumeRefresh(`refresh:${jti}`, `family:${family}:revoked`, ttlSec),
    );
    return status === 'ok'
      ? { status, userId }
      : { status: status as 'missing' | 'revoked' | 'reused' };
  }

  /** Redis down → 503, never a misleading 401. */
  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch {
      throw new DependencyUnavailableException('redis');
    }
  }
}
