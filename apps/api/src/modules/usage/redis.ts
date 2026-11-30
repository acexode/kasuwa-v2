import Redis from 'ioredis';

export const S7_REDIS = Symbol('S7_REDIS');

export function createRedis(url: string = process.env.REDIS_URL ?? 'redis://127.0.0.1:6390'): Redis {
  const r = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: false });
  r.on('error', () => undefined);
  return r;
}

/**
 * Atomic window counter. KEYS[1] counter; ARGV: amount, max, ttl_ms, consume(1|0).
 * Returns {allowed, used_before, ttl_ms}. Allowed means used_before + amount <= max.
 */
export const WINDOW_LUA = `
local cur = tonumber(redis.call('GET', KEYS[1]) or '0')
local amount = tonumber(ARGV[1])
local max = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])
local consume = ARGV[4] == '1'
local pttl = redis.call('PTTL', KEYS[1])
if pttl < 0 then pttl = ttl end
if cur + amount > max then
  return {0, tostring(cur), pttl}
end
if consume then
  redis.call('INCRBYFLOAT', KEYS[1], amount)
  if redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ttl) end
end
return {1, tostring(cur), pttl}
`;
