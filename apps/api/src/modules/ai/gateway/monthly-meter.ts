import type Redis from 'ioredis';

/** Credits held for a call while it runs, so a burst of parallel calls cannot all slip under the limit. Settled to the real cost afterwards. */
export const MONTH_RESERVE = 1;

const monthKey = (now: Date): string => `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
const TTL_SECONDS = 40 * 86_400;

/** Deny when used >= limit, otherwise add the reservation. -1 means the counter is not seeded yet. */
const RESERVE_LUA = `
local cur = redis.call('GET', KEYS[1])
if not cur then return {-1, '0'} end
cur = tonumber(cur)
if cur >= tonumber(ARGV[1]) then return {0, tostring(cur)} end
redis.call('INCRBYFLOAT', KEYS[1], ARGV[2])
return {1, tostring(cur + tonumber(ARGV[2]))}`;

export type Reservation = { ok: boolean; used: number };

/**
 * This month's AI credits per workspace as one shared counter: a Redis key every API process updates atomically (a Lua script checks and
 * reserves in one step). Seeded from the call audit when the month's key does not exist. Without Redis it falls back to a process-local
 * counter with the same semantics, which is exact for a single process.
 */
export class MonthlyMeter {
  private readonly local = new Map<string, number>();
  private readonly notified = new Set<string>();

  constructor(private readonly redis?: Redis, private readonly now: () => Date = () => new Date()) {}

  private key(tenantId: string): string {
    return `ai:month-credits:${tenantId}:${monthKey(this.now())}`;
  }

  /** Checks against `limit` and holds `reserve` credits in one atomic step. `seed` reads this month's spend from the audit when the counter is missing. */
  async reserve(tenantId: string, limit: number, reserve: number, seed: () => Promise<number>): Promise<Reservation> {
    const key = this.key(tenantId);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (this.redis) {
        try {
          const [state, used] = (await this.redis.eval(RESERVE_LUA, 1, key, String(limit), String(reserve))) as [number, string];
          if (state !== -1) return { ok: state === 1, used: Number(used) };
          await this.redis.set(key, String(await seed()), 'EX', TTL_SECONDS, 'NX');
          continue;
        } catch {
          // Redis is down: fall through to the local counter rather than refusing every AI call.
        }
      }
      if (!this.local.has(key)) {
        const seeded = await seed();
        // Another call may have seeded while this one waited: keep its counter.
        if (!this.local.has(key)) this.local.set(key, seeded);
      }
      const cur = this.local.get(key)!;
      if (cur >= limit) return { ok: false, used: cur };
      this.local.set(key, cur + reserve);
      return { ok: true, used: cur + reserve };
    }
    return { ok: true, used: 0 };
  }

  /** Adds `delta` (may be negative: actual cost minus the reservation). Returns the new total, or null when the counter is not seeded. */
  async settle(tenantId: string, delta: number): Promise<number | null> {
    if (delta === 0) return null;
    const key = this.key(tenantId);
    if (this.redis) {
      try {
        if (await this.redis.exists(key)) return Number(await this.redis.incrbyfloat(key, delta));
        return null;
      } catch {
        // fall through
      }
    }
    if (!this.local.has(key)) return null;
    const next = this.local.get(key)! + delta;
    this.local.set(key, next);
    return next;
  }

  /** True the first time per workspace, month and level; used so admins are told once at 80% and once at 100%. */
  async firstTime(tenantId: string, level: 'warning' | 'reached'): Promise<boolean> {
    const key = `ai:month-notified:${tenantId}:${monthKey(this.now())}:${level}`;
    if (this.redis) {
      try {
        return (await this.redis.set(key, '1', 'EX', TTL_SECONDS, 'NX')) === 'OK';
      } catch {
        // fall through
      }
    }
    if (this.notified.has(key)) return false;
    this.notified.add(key);
    return true;
  }

  /** Forgets the counter so the next call re-reads the audit (after a limit change or in tests). */
  async reset(tenantId: string): Promise<void> {
    const key = this.key(tenantId);
    this.local.delete(key);
    await this.redis?.del(key).catch(() => undefined);
  }
}
