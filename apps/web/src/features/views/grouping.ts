import { userDateTimeFormat } from '@/lib/locale-defaults';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';

export const EMPTY_GROUP = '__empty__';

export type RowGroup = { key: string; label: string; color?: string; rows: RecordRow[] };

/** Groups rows by a field. SELECT fields use option order (and show empty columns); others use first-seen order. */
export function groupRows(rows: RecordRow[], field: FieldMetadata | undefined, opts: { hideEmpty?: boolean; hidden?: string[]; order?: 'position' | 'asc' | 'desc' } = {}): RowGroup[] {
  if (!field) return [{ key: 'all', label: '', rows }];
  const map = new Map<string, RowGroup>();
  if (field.type === 'SELECT') {
    for (const o of [...(field.options ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))) map.set(o.value, { key: o.value, label: o.label, color: o.color, rows: [] });
  }
  for (const r of rows) {
    const raw = r[field.apiName];
    const key = raw === null || raw === undefined || raw === '' ? EMPTY_GROUP : typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
    let g = map.get(key);
    if (!g) map.set(key, (g = { key, label: key === EMPTY_GROUP ? '' : key, rows: [] }));
    g.rows.push(r);
  }
  let out = [...map.values()];
  if (field.type !== 'SELECT' || opts.order === 'asc' || opts.order === 'desc') {
    out.sort((a, b) => (a.key === EMPTY_GROUP ? 1 : b.key === EMPTY_GROUP ? -1 : a.label.localeCompare(b.label)) * (opts.order === 'desc' ? -1 : 1));
  }
  if (map.has(EMPTY_GROUP)) out = [...out.filter((g) => g.key !== EMPTY_GROUP), map.get(EMPTY_GROUP)!];
  const hidden = new Set(opts.hidden ?? []);
  return out.filter((g) => !hidden.has(g.key) && !(opts.hideEmpty && g.rows.length === 0));
}

/** The value to PATCH when a card is dropped into a column. */
export const groupValue = (key: string): string | null => (key === EMPTY_GROUP ? null : key);

/** Optimistic move: returns a new row list with `id` placed in column `to` (does not mutate). */
export function moveRow(rows: RecordRow[], id: string, fieldApi: string, to: string): RecordRow[] {
  return rows.map((r) => (r.id === id ? { ...r, [fieldApi]: groupValue(to) } : r));
}

// ---------------------------------------------------------------------------------------------
// Calendar math (pure, UTC-free: works on local y/m/d so the grid never shifts with the time zone)
// ---------------------------------------------------------------------------------------------

export type Ymd = string; // YYYY-MM-DD
export const ymd = (d: Date): Ymd => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const parseYmd = (s: Ymd): Date => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};
export const addDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export function startOfWeek(d: Date, weekStartsOn: number = 1): Date {
  const diff = (d.getDay() - weekStartsOn + 7) % 7;
  return addDays(d, -diff);
}

/** The visible grid for a month: whole weeks from the first to the last day (4-6 rows). */
export function monthGrid(anchor: Date, weekStartsOn: number = 1): Date[][] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  const start = startOfWeek(first, weekStartsOn);
  const weeks: Date[][] = [];
  let cur = start;
  do {
    const w: Date[] = [];
    for (let i = 0; i < 7; i++, cur = addDays(cur, 1)) w.push(cur);
    weeks.push(w);
  } while (cur <= last);
  return weeks;
}

export const weekDays = (anchor: Date, weekStartsOn: number = 1): Date[] => {
  const s = startOfWeek(anchor, weekStartsOn);
  return Array.from({ length: 7 }, (_, i) => addDays(s, i));
};

export type CalendarLayout = 'day' | 'week' | 'month';

/** Inclusive [from, to] day range displayed for a layout (for the records query filter). */
export function visibleRange(anchor: Date, layout: CalendarLayout, weekStartsOn: number = 1): { from: Ymd; to: Ymd } {
  if (layout === 'day') return { from: ymd(anchor), to: ymd(anchor) };
  if (layout === 'week') {
    const d = weekDays(anchor, weekStartsOn);
    return { from: ymd(d[0]!), to: ymd(d[6]!) };
  }
  const g = monthGrid(anchor, weekStartsOn);
  return { from: ymd(g[0]![0]!), to: ymd(g[g.length - 1]![6]!) };
}

export function stepAnchor(anchor: Date, layout: CalendarLayout, dir: -1 | 1): Date {
  if (layout === 'day') return addDays(anchor, dir);
  if (layout === 'week') return addDays(anchor, 7 * dir);
  return new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
}

/** Local calendar day of a DATE (YYYY-MM-DD) or DATE_TIME (ISO instant) value. */
export function dayOf(value: unknown, timeZone?: string): Ymd | null {
  if (typeof value !== 'string' || !value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  if (!timeZone) return ymd(d);
  const p = Object.fromEntries(userDateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

export function eventsByDay(rows: RecordRow[], startField: string, endField: string | undefined, timeZone?: string): Map<Ymd, RecordRow[]> {
  const map = new Map<Ymd, RecordRow[]>();
  for (const r of rows) {
    const s = dayOf(r[startField], timeZone);
    if (!s) continue;
    const e = (endField && dayOf(r[endField], timeZone)) || s;
    const last = e < s ? s : e;
    // Multi-day events appear on every day they cover (capped to keep a bad range from exploding).
    for (let d = parseYmd(s), n = 0; ymd(d) <= last && n < 62; d = addDays(d, 1), n++) {
      const k = ymd(d);
      map.set(k, [...(map.get(k) ?? []), r]);
    }
  }
  return map;
}

/** New field value when an event is dropped on `day`: keeps the time of day and the time zone offset for DATE_TIME. */
export function rescheduleValue(original: unknown, day: Ymd, type: 'DATE' | 'DATE_TIME'): string {
  if (type === 'DATE' || typeof original !== 'string' || /^\d{4}-\d{2}-\d{2}$/.test(original)) return day;
  const old = new Date(original);
  const [y, m, d] = day.split('-').map(Number);
  const next = new Date(old);
  next.setFullYear(y!, m! - 1, d!);
  return next.toISOString();
}

/** Server filter for the visible calendar window on a start field. */
export function rangeFilter(field: string, type: 'DATE' | 'DATE_TIME', r: { from: Ymd; to: Ymd }) {
  const to = ymd(addDays(parseYmd(r.to), 1));
  // Timestamps are widened by a day each side so the viewer's time zone never hides an event at the edge.
  if (type === 'DATE') return { [field]: { gte: r.from, lt: to } };
  return { [field]: { gte: `${ymd(addDays(parseYmd(r.from), -1))}T00:00:00.000Z`, lt: `${ymd(addDays(parseYmd(to), 1))}T00:00:00.000Z` } };
}
