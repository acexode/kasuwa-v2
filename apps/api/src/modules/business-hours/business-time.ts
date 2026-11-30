/**
 * Pure business-time arithmetic. A calendar is a time zone, weekly opening windows (minutes after local midnight) and a
 * set of holidays (local dates, closed all day or closing early). All results are real instants; local wall-clock handling
 * goes through Intl so DST zones work. Nothing here touches the database.
 */

export type Window = [startMin: number, endMin: number];
/** Index 0 = Sunday ... 6 = Saturday. */
export type WeeklyHours = Record<number, Window[]>;
export type HolidayRule = { closed: true } | { closed: false; closesAtMin: number };
export type BusinessCalendar = { timeZone: string; weekly: WeeklyHours; holidays: Map<string, HolidayRule> };

const MIN = 60_000;
const DAY_MIN = 1440;
const MAX_DAYS = 3660; // ten years of closed days means a misconfigured calendar; stop rather than loop forever

export const ALWAYS_OPEN = (timeZone = 'UTC'): BusinessCalendar => ({
  timeZone,
  weekly: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [[0, DAY_MIN] as Window]])),
  holidays: new Map(),
});

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(tz, f);
  }
  return f;
}

export type LocalParts = { y: number; m: number; d: number; minutes: number; weekday: number };

export function localParts(at: Date, tz: string): LocalParts {
  const p = Object.fromEntries(fmt(tz).formatToParts(at).map((x) => [x.type, x.value]));
  const y = Number(p.year), m = Number(p.month), d = Number(p.day);
  return { y, m, d, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

const offsetMs = (at: Date, tz: string): number => {
  const p = Object.fromEntries(fmt(tz).formatToParts(at).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
};

/** The instant at which the wall clock in `tz` reads y-m-d + `minutes` (a skipped DST time shifts forward). */
export function zonedToUtc(y: number, m: number, d: number, minutes: number, tz: string): Date {
  const naive = Date.UTC(y, m - 1, d, 0, minutes);
  let guess = naive - offsetMs(new Date(naive), tz);
  guess = naive - offsetMs(new Date(guess), tz);
  return new Date(guess);
}

export const dateKey = (y: number, m: number, d: number): string => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

const addDays = (y: number, m: number, d: number, n: number): { y: number; m: number; d: number; weekday: number } => {
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), weekday: t.getUTCDay() };
};

/** Opening windows for one local day after applying holidays; sorted and merged. */
export function windowsFor(cal: BusinessCalendar, y: number, m: number, d: number, weekday: number): Window[] {
  const hol = cal.holidays.get(dateKey(y, m, d));
  if (hol?.closed) return [];
  let ws = (cal.weekly[weekday] ?? []).map(([a, b]): Window => [a, b]).filter(([a, b]) => b > a);
  if (hol && !hol.closed) ws = ws.map(([a, b]): Window => [a, Math.min(b, hol.closesAtMin)]).filter(([a, b]) => b > a);
  ws.sort((p, q) => p[0] - q[0]);
  const merged: Window[] = [];
  for (const w of ws) {
    const last = merged[merged.length - 1];
    if (last && w[0] <= last[1]) last[1] = Math.max(last[1], w[1]);
    else merged.push([w[0], w[1]]);
  }
  return merged;
}

const hasAnyHours = (cal: BusinessCalendar): boolean => Object.values(cal.weekly).some((w) => w.some(([a, b]) => b > a));

/** Real-time [start, end] intervals of open time, day by day, starting from the local day of `from`. */
function* openIntervals(cal: BusinessCalendar, from: Date): Generator<[Date, Date]> {
  if (!hasAnyHours(cal)) return;
  const p = localParts(from, cal.timeZone);
  for (let i = 0; i < MAX_DAYS; i++) {
    const day = addDays(p.y, p.m, p.d, i);
    for (const [a, b] of windowsFor(cal, day.y, day.m, day.d, day.weekday)) {
      yield [zonedToUtc(day.y, day.m, day.d, a, cal.timeZone), zonedToUtc(day.y, day.m, day.d, b, cal.timeZone)];
    }
  }
}

export function isOpen(cal: BusinessCalendar, at: Date): boolean {
  const p = localParts(at, cal.timeZone);
  return windowsFor(cal, p.y, p.m, p.d, p.weekday).some(([a, b]) => p.minutes >= a && p.minutes < b);
}

export function nextOpen(cal: BusinessCalendar, at: Date): Date {
  for (const [s, e] of openIntervals(cal, at)) {
    if (e <= at) continue;
    return s > at ? s : at;
  }
  return at;
}

/** Adds `minutes` of open time to `start`. With 0 minutes it returns `start` when open, else the next opening. */
export function addBusinessMinutes(cal: BusinessCalendar, start: Date, minutes: number): Date {
  if (minutes < 0) throw new RangeError('minutes must be >= 0');
  if (!hasAnyHours(cal)) return start;
  let left = Math.round(minutes * MIN);
  if (left === 0) return isOpen(cal, start) ? start : nextOpen(cal, start);
  for (const [s, e] of openIntervals(cal, start)) {
    const from = s > start ? s : start;
    if (e <= from) continue;
    const avail = e.getTime() - from.getTime();
    if (left <= avail) return new Date(from.getTime() + left);
    left -= avail;
  }
  return start;
}

/** Open minutes in [from, to), rounded down. */
export function businessMinutesBetween(cal: BusinessCalendar, from: Date, to: Date): number {
  if (to <= from) return 0;
  if (!hasAnyHours(cal)) return Math.floor((to.getTime() - from.getTime()) / MIN);
  let ms = 0;
  for (const [s, e] of openIntervals(cal, from)) {
    if (s >= to) break;
    const a = s > from ? s : from;
    const b = e < to ? e : to;
    if (b > a) ms += b.getTime() - a.getTime();
  }
  return Math.floor(ms / MIN);
}

// ---- parsing helpers (API input) ---------------------------------------------------------------

export const parseHm = (s: string): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) throw new RangeError(`Invalid time "${s}", expected HH:MM`);
  const v = Number(m[1]) * 60 + Number(m[2]);
  if (Number(m[2]) > 59 || v > DAY_MIN) throw new RangeError(`Invalid time "${s}"`);
  return v;
};

export const formatHm = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

export const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type WeeklyInput = Partial<Record<(typeof DAY_NAMES)[number], [string, string][]>>;

export function weeklyFromInput(input: WeeklyInput): WeeklyHours {
  const out: WeeklyHours = {};
  DAY_NAMES.forEach((k, i) => {
    out[i] = (input[k] ?? []).map(([a, b]): Window => {
      const w: Window = [parseHm(a), parseHm(b)];
      if (w[1] <= w[0]) throw new RangeError(`Window ${a}-${b} ends before it starts`);
      return w;
    });
  });
  return out;
}

export function weeklyToInput(w: WeeklyHours): WeeklyInput {
  const out: WeeklyInput = {};
  DAY_NAMES.forEach((k, i) => { out[k] = (w[i] ?? []).map(([a, b]): [string, string] => [formatHm(a), formatHm(b)]); });
  return out;
}

export const isValidTimeZone = (tz: string): boolean => {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
};
