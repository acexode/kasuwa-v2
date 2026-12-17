import type { AgentTrigger } from '@/features/ai/api';

/** Schedules the agent form offers; anything else stays a custom five-field cron expression. */
export type Days = 'daily' | 'weekdays' | 'custom';

const pad = (n: number) => String(n).padStart(2, '0');

/** Pure: cron for a time of day. Times run in UTC, like the scheduler. */
export function buildCron(time: string, days: Exclude<Days, 'custom'>): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return `${mi} ${h} * * ${days === 'weekdays' ? '1-5' : '*'}`;
}

/** Pure: reads back what `buildCron` wrote ("0 9 * * 1-5" is weekdays at 09:00); any other expression is custom. */
export function parseCron(expr: string): { days: Days; time: string } {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5)$/.exec(expr.trim());
  if (!m) return { days: 'custom', time: '' };
  return { days: m[3] === '1-5' ? 'weekdays' : 'daily', time: `${pad(Number(m[2]))}:${pad(Number(m[1]))}` };
}

export type TriggerWords = {
  daily: (time: string) => string;
  weekdays: (time: string) => string;
  custom: (cron: string) => string;
  event: (what: string, object: string | null) => string;
  events: Record<string, string>;
};

/** Pure: one line for a trigger, in the words of the page ("Every weekday at 09:00 UTC"). */
export function describeTrigger(tr: AgentTrigger, w: TriggerWords): string {
  if (tr.type === 'cron') {
    const p = parseCron(tr.cron);
    return p.days === 'daily' ? w.daily(p.time) : p.days === 'weekdays' ? w.weekdays(p.time) : w.custom(tr.cron);
  }
  return w.event(w.events[tr.event] ?? tr.event, tr.object ?? null);
}

const CRON_RANGES: Array<[number, number]> = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];

/** Same rule as the server: five fields, each item inside its range. */
export function isValidCronExpr(expr: string): boolean {
  const f = expr.trim().split(/\s+/);
  return f.length === 5 && f.every((spec, i) => spec.split(',').every((part) => {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!m) return false;
    if (m[2] !== undefined && Number(m[2]) < 1) return false;
    if (m[1] === '*') return true;
    const [a, b] = m[1]!.split('-').map(Number) as [number, number | undefined];
    const hi = b ?? a;
    return a >= CRON_RANGES[i]![0] && hi <= CRON_RANGES[i]![1] && a <= hi;
  }));
}
