/**
 * TOKEN BUCKET, as one Redis Lua script.
 *
 * Picture a bucket holding up to CAPACITY tokens, refilled at RATE tokens/sec.
 * Each request takes one token; empty bucket → 429. CAPACITY = allowed burst,
 * RATE = sustained throughput (20 cap / 0.333 per sec ≈ 20 requests/minute).
 *
 * WHY LUA: it's a read-modify-write (read tokens → compute → write back). With
 * 3 API instances doing that from Node, two could read "1 token left" at the
 * same time and BOTH allow the request. Redis runs a script atomically.
 *
 * WHY Redis `TIME`: every instance uses the REDIS clock, so API servers with
 * skewed clocks still agree on how much time has passed.
 *
 * KEYS[1] = rl:{userId}
 * ARGV    = capacity, refillPerSec, ttlSec
 * returns { allowed (0|1), remaining (int), retryAfterSec (int) }
 */
export const TOKEN_BUCKET_LUA = `
local capacity = tonumber(ARGV[1])
local rate     = tonumber(ARGV[2])
local t   = redis.call('TIME')                       -- { seconds, microseconds }
local now = tonumber(t[1]) + tonumber(t[2]) / 1000000

local state  = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(state[1]) or capacity        -- new user: full bucket
local ts     = tonumber(state[2]) or now

-- refill for the time elapsed since the last request, never above capacity
tokens = math.min(capacity, tokens + math.max(0, now - ts) * rate)

local allowed = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
end

redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'ts', tostring(now))
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3]))     -- idle buckets disappear

local retryAfter = 0
if allowed == 0 then retryAfter = math.ceil((1 - tokens) / rate) end
return { allowed, math.floor(tokens), retryAfter }
`;
