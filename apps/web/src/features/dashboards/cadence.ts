/** The three cadences the schedule form offers, and their cron form. Anything else (set through the API) is shown as raw cron. */
export type Cadence = { freq: 'daily' | 'weekly' | 'monthly'; hour: number; minute: number; weekday: number; day: number };

export const defaultCadence: Cadence = { freq: 'weekly', hour: 8, minute: 0, weekday: 1, day: 1 };

export function toCron(c: Cadence): string {
  const base = `${c.minute} ${c.hour}`;
  if (c.freq === 'daily') return `${base} * * *`;
  if (c.freq === 'weekly') return `${base} * * ${c.weekday}`;
  return `${base} ${c.day} * *`;
}

export function parseCron(cron: string): Cadence | null {
  const m = /^(\d{1,2}) (\d{1,2}) (\*|\d{1,2}) \* (\*|[0-7])$/.exec(cron.trim());
  if (!m) return null;
  const [, min, hour, dom, dow] = m;
  const minute = Number(min);
  const h = Number(hour);
  if (minute > 59 || h > 23) return null;
  if (dom === '*' && dow === '*') return { ...defaultCadence, freq: 'daily', hour: h, minute };
  if (dom === '*') return { ...defaultCadence, freq: 'weekly', hour: h, minute, weekday: Number(dow) % 7 };
  if (dow === '*') return { ...defaultCadence, freq: 'monthly', hour: h, minute, day: Number(dom) };
  return null;
}

export const timeLabel = (c: Pick<Cadence, 'hour' | 'minute'>) => `${String(c.hour).padStart(2, '0')}:${String(c.minute).padStart(2, '0')}`;
