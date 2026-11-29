import { addAmounts, categoryOf, cumulative, zero, type Amounts, type StageMap } from './forecast.logic';

/** The Home period switch. */
export const HOME_RANGES = ['today', '7d', '30d', 'quarter'] as const;
export type HomeRange = (typeof HOME_RANGES)[number];

export type DateWindow = { from: string; to: string };
export type HomeWindows = {
  /** Won deals count when they closed inside this window. */
  closed: DateWindow;
  /** Open deals count when they are expected to close inside this window. */
  open: DateWindow;
  /** Quota for a rolling window is the quarter's quota scaled by days / quarterDays. */
  quotaShare: number;
};

const DAY = 86_400_000;
const utc = (d: string): number => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number): string => new Date(utc(d) + n * DAY).toISOString().slice(0, 10);
export const daysInclusive = (w: DateWindow): number => Math.round((utc(w.to) - utc(w.from)) / DAY) + 1;

/** The calendar date in `timeZone` (falls back to UTC for an unknown zone). */
export function todayIn(timeZone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Calendar quarter containing `today`, used when the tenant has no fiscal calendar. */
export function calendarQuarter(today: string): DateWindow {
  const y = Number(today.slice(0, 4));
  const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3);
  const start = new Date(Date.UTC(y, q * 3, 1));
  const end = new Date(Date.UTC(y, q * 3 + 3, 0));
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

/**
 * Rolling ranges look both ways from today: what closed in the last N days, and what is due to close in the next N.
 * "Quarter" is the fiscal quarter for both, as the forecast page shows it.
 */
export function homeWindows(range: HomeRange, today: string, quarter: DateWindow): HomeWindows {
  if (range === 'quarter') return { closed: quarter, open: quarter, quotaShare: 1 };
  const n = range === 'today' ? 1 : range === '7d' ? 7 : 30;
  const quarterDays = Math.max(1, daysInclusive(quarter));
  return { closed: { from: addDays(today, -(n - 1)), to: today }, open: { from: today, to: addDays(today, n - 1) }, quotaShare: Math.min(1, n / quarterDays) };
}

export type Money = { amountMinor?: string | number; currencyCode?: string } | null | undefined;
export type Rates = ReadonlyMap<string, number | null>;

/** Converts to the target currency; null when the amount is not money or no rate is stored for its currency. */
export function convertMinor(m: Money, target: string, rates: Rates): number | null {
  if (!m || m.amountMinor === undefined || m.amountMinor === null || m.amountMinor === '') return null;
  const n = Number(m.amountMinor);
  if (!Number.isFinite(n)) return null;
  const from = m.currencyCode ?? target;
  if (from === target) return n;
  const r = rates.get(from);
  return r === undefined || r === null ? null : Math.round(n * r);
}

export type DealLike = {
  id?: string; stage?: unknown; amount?: Money; closeDate?: unknown; ownerId?: unknown;
};
export type StageKinds = { won: ReadonlySet<string>; lost: ReadonlySet<string>; names: ReadonlyMap<string, string> };

const inWindow = (date: unknown, w: DateWindow): boolean => typeof date === 'string' && date.slice(0, 10) >= w.from && date.slice(0, 10) <= w.to;

export type HomeAggregate = {
  perOwner: Map<string | null, Amounts>;
  stages: Map<string, { count: number; total: number }>;
  openCount: number;
  openTotal: number;
  noRate: Set<string>;
};

/** Sums deals into forecast categories per owner and into open pipeline by stage, converting every amount to `target`. */
export function aggregateDeals(deals: DealLike[], o: { windows: HomeWindows; kinds: StageKinds; stageMap: StageMap; target: string; rates: Rates }): HomeAggregate {
  const out: HomeAggregate = { perOwner: new Map(), stages: new Map(), openCount: 0, openTotal: 0, noRate: new Set() };
  for (const d of deals) {
    const stage = String(d.stage ?? '');
    if (o.kinds.lost.has(stage)) continue;
    const won = o.kinds.won.has(stage);
    if (!inWindow(d.closeDate, won ? o.windows.closed : o.windows.open)) continue;
    const money = convertMinor(d.amount, o.target, o.rates);
    if (d.amount?.amountMinor && money === null) out.noRate.add(d.amount.currencyCode ?? '');
    const amount = money ?? 0;
    const cat = won ? 'CLOSED' : categoryOf(stage, o.stageMap);
    if (cat) {
      const owner = typeof d.ownerId === 'string' ? d.ownerId : null;
      const cur = out.perOwner.get(owner) ?? zero();
      cur[cat] += amount;
      out.perOwner.set(owner, cur);
    }
    if (!won) {
      const s = out.stages.get(stage) ?? { count: 0, total: 0 };
      s.count += 1;
      s.total += amount;
      out.stages.set(stage, s);
      out.openCount += 1;
      out.openTotal += amount;
    }
  }
  return out;
}

export const sumOwners = (m: Map<string | null, Amounts>): Amounts => [...m.values()].reduce(addAmounts, zero());
export { cumulative };

export type AttentionDeal = DealLike & { name?: unknown; isRotting?: unknown; rottingSince?: unknown };

/** Open deals of one rep that are stuck or overdue and due no later than the end of the window, worst first. */
export function attentionDeals(deals: AttentionDeal[], o: { today: string; windowEnd: string; kinds: StageKinds }): AttentionDeal[] {
  const list = deals.filter((d) => {
    const stage = String(d.stage ?? '');
    if (o.kinds.won.has(stage) || o.kinds.lost.has(stage)) return false;
    const date = typeof d.closeDate === 'string' ? d.closeDate.slice(0, 10) : null;
    const overdue = date !== null && date < o.today;
    return (overdue || d.isRotting === true) && (date === null || date <= o.windowEnd);
  });
  return list.sort((a, b) => String(a.closeDate ?? '9999').localeCompare(String(b.closeDate ?? '9999')));
}
