/** Call centre leaderboard: pure scoring and ranking. No I/O. */

export const BOARD_PERIODS = ['week', 'month', 'quarter'] as const;
export type BoardPeriod = (typeof BOARD_PERIODS)[number];

export type Weights = { qa: number; csat: number; calls: number; adherence: number };
export const DEFAULT_WEIGHTS: Weights = { qa: 40, csat: 30, calls: 20, adherence: 10 };
export const DEFAULT_CALLS_PER_DAY = 20;

/** The four 0-100 parts of an agent's score; null when there is no data for that part. */
export type Parts = { qa: number | null; csat: number | null; calls: number | null; adherence: number | null };

/**
 * Pure: weighted overall score 0-100. A part with no data drops out and the remaining weights are scaled up, so an agent is
 * never marked down for something nobody measured. Null when no part has data.
 */
export function overallScore(parts: Parts, w: Weights): number | null {
  let num = 0;
  let den = 0;
  for (const k of ['qa', 'csat', 'calls', 'adherence'] as const) {
    const v = parts[k];
    if (v === null || w[k] <= 0) continue;
    num += v * w[k];
    den += w[k];
  }
  return den === 0 ? null : Math.round(num / den);
}

/** Pure: CSAT on the 1-5 scale as a 0-100 part. */
export const csatPart = (csat: number | null): number | null => (csat === null ? null : Math.min(100, Math.round((csat / 5) * 100)));

/** Pure: calls handled against the target of `perDay` calls on each working day (Monday to Friday) so far. */
export function callsPart(calls: number, perDay: number, workdays: number): number {
  const target = Math.max(1, perDay * Math.max(1, workdays));
  return Math.min(100, Math.round((calls / target) * 100));
}

/** Pure: Monday-to-Friday days in [from, to), counting UTC dates (the period bounds are already local midnights). */
export function weekdaysBetween(from: Date, to: Date): number {
  let n = 0;
  for (let t = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()); t < to.getTime(); t += 86_400_000) {
    const d = new Date(t).getUTCDay();
    if (d !== 0 && d !== 6) n++;
  }
  return n;
}

export type Ranked<T> = T & { rank: number };

/** Pure: highest overall first, agents without a score last, ties broken by calls then name so the order is stable. */
export function rankAgents<T extends { overall: number | null; calls: number; name: string }>(rows: T[]): Ranked<T>[] {
  return [...rows]
    .sort((a, b) => (b.overall ?? -1) - (a.overall ?? -1) || b.calls - a.calls || a.name.localeCompare(b.name))
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

export type Biggest = { metric: 'qa' | 'csat' | 'adherence'; from: number; to: number; change: number };

/**
 * Pure: the part that moved most between two periods, in comparable points (CSAT counts 20 points per 1.0). `direction` picks the
 * biggest rise or the biggest fall.
 */
export function biggestMove(
  before: { qa: number | null; csat: number | null; adherence: number | null },
  after: { qa: number | null; csat: number | null; adherence: number | null },
  direction: 'up' | 'down',
): Biggest | null {
  let best: Biggest | null = null;
  for (const m of ['qa', 'csat', 'adherence'] as const) {
    const a = before[m];
    const b = after[m];
    if (a === null || b === null) continue;
    const change = (m === 'csat' ? (b - a) * 20 : b - a) * (direction === 'up' ? 1 : -1);
    if (change > 0 && (!best || change > best.change)) best = { metric: m, from: a, to: b, change };
  }
  return best;
}

export const validWeights = (w: Weights): boolean => Object.values(w).every((v) => Number.isInteger(v) && v >= 0 && v <= 100) && w.qa + w.csat + w.calls + w.adherence === 100;

/** The workspace's local day starts at 00:00 West Africa Time (UTC+1, no daylight saving). */
export const LOCAL_OFFSET_MS = 3_600_000;

/** Pure: the current period (calendar week from Monday, month or quarter) up to `now`, and the whole period before it. */
export function periodBounds(period: BoardPeriod, now = new Date()): { from: Date; to: Date; prevFrom: Date; prevTo: Date } {
  const local = new Date(now.getTime() + LOCAL_OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const d = local.getUTCDate();
  const at = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd) - LOCAL_OFFSET_MS);
  let from: Date;
  let prevFrom: Date;
  if (period === 'week') {
    const monday = d - ((local.getUTCDay() + 6) % 7);
    from = at(y, m, monday);
    prevFrom = at(y, m, monday - 7);
  } else if (period === 'month') {
    from = at(y, m, 1);
    prevFrom = at(y, m - 1, 1);
  } else {
    const q = Math.floor(m / 3) * 3;
    from = at(y, q, 1);
    prevFrom = at(y, q - 3, 1);
  }
  return { from, to: now, prevFrom, prevTo: from };
}
