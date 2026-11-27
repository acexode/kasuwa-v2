export type AvailabilityRule = { day: number; start: string; end: string };

export type SlotConfig = {
  timeZone: string;
  rules: AvailabilityRule[];
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minNoticeMinutes: number;
  maxDaysAhead: number;
  /** Step between slot starts; defaults to the duration. */
  stepMinutes?: number;
};

export type Busy = { start: Date; end: Date };
export type Slot = { start: string; end: string };

/** Offset (minutes east of UTC) of `tz` at the instant `at`, via Intl (handles DST). */
export function tzOffsetMinutes(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
}

/** Converts a wall-clock time in `tz` to a UTC instant. Two passes settle DST edges. */
export function zonedToUtc(date: string, time: string, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const naive = Date.UTC(y, m - 1, d, hh, mm);
  let guess = naive - tzOffsetMinutes(tz, new Date(naive)) * 60000;
  guess = naive - tzOffsetMinutes(tz, new Date(guess)) * 60000;
  return new Date(guess);
}

const ymd = (d: Date, tz: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const dayOfWeek = (date: string): number => new Date(`${date}T12:00:00Z`).getUTCDay();
const addDays = (date: string, n: number): string => new Date(new Date(`${date}T12:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);

/**
 * Open slots between `from` and `to` (UTC instants). A slot is open when it lies inside an availability
 * rule (host time zone), respects minimum notice and the booking horizon, and its buffered window
 * [start - before, end + after] does not overlap any busy period.
 */
export function computeSlots(cfg: SlotConfig, busy: Busy[], from: Date, to: Date, now: Date = new Date()): Slot[] {
  const earliest = now.getTime() + cfg.minNoticeMinutes * 60000;
  const latest = Math.min(to.getTime(), now.getTime() + cfg.maxDaysAhead * 86400000);
  const step = (cfg.stepMinutes ?? cfg.durationMinutes) * 60000;
  const dur = cfg.durationMinutes * 60000;
  const out: Slot[] = [];
  let day = addDays(ymd(from, cfg.timeZone), -1);
  const lastDay = addDays(ymd(to, cfg.timeZone), 1);
  for (; day <= lastDay; day = addDays(day, 1)) {
    for (const rule of cfg.rules.filter((r) => r.day === dayOfWeek(day))) {
      const winStart = zonedToUtc(day, rule.start, cfg.timeZone).getTime();
      const winEnd = zonedToUtc(day, rule.end, cfg.timeZone).getTime();
      for (let s = winStart; s + dur <= winEnd; s += step) {
        if (s < from.getTime() || s < earliest || s + dur > latest + 1) continue;
        const bs = s - cfg.bufferBeforeMinutes * 60000;
        const be = s + dur + cfg.bufferAfterMinutes * 60000;
        if (busy.some((b) => b.start.getTime() < be && b.end.getTime() > bs)) continue;
        out.push({ start: new Date(s).toISOString(), end: new Date(s + dur).toISOString() });
      }
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

export function validateRules(rules: unknown): AvailabilityRule[] {
  if (!Array.isArray(rules)) throw new Error('availability must be a list');
  return rules.map((r) => {
    const { day, start, end } = r as AvailabilityRule;
    if (!Number.isInteger(day) || day < 0 || day > 6) throw new Error('availability day must be 0-6');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) || start >= end) throw new Error('availability needs start < end as HH:MM');
    return { day, start, end };
  });
}
