import type { WindowUnit } from './usage.types';

const SEC = 1000;
export type Bucket = { key: string; ttlMs: number; startMs: number; endMs: number };

/** Fixed windows. Calendar windows (day/week/month) use UTC; rate windows are epoch-aligned. */
export function bucketFor(unit: WindowUnit, size: number, now: number = Date.now()): Bucket {
  const n = Math.max(1, size);
  const fixed: Partial<Record<WindowUnit, number>> = { second: SEC, minute: 60 * SEC, hour: 3600 * SEC };
  const ms = fixed[unit];
  if (ms) {
    const len = ms * n;
    const start = Math.floor(now / len) * len;
    return { key: `${unit}${n}:${start}`, startMs: start, endMs: start + len, ttlMs: start + len - now + SEC };
  }
  const d = new Date(now);
  let start: number;
  let end: number;
  if (unit === 'day') {
    start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    end = start + 86400000 * n;
  } else if (unit === 'week') {
    const dow = (d.getUTCDay() + 6) % 7; // Monday start
    start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow);
    end = start + 7 * 86400000 * n;
  } else {
    start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1);
  }
  return { key: `${unit}${n}:${start}`, startMs: start, endMs: end, ttlMs: end - now + 86400000 };
}

export function periodStart(unit: 'day' | 'week' | 'month', now: number = Date.now()): Date {
  return new Date(bucketFor(unit, 1, now).startMs);
}
