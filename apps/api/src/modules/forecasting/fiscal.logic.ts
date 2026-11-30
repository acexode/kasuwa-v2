export type FiscalKind = 'YEAR' | 'QUARTER' | 'PERIOD';
export type PeriodDef = { fiscalYear: number; kind: FiscalKind; number: number; name: string; startsOn: string; endsOn: string };

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const utc = (y: number, m0: number, d: number) => new Date(Date.UTC(y, m0, d));
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

export const WEEK_PATTERNS = ['4-4-5', '4-5-4', '5-4-4'] as const;
export type WeekPattern = (typeof WEEK_PATTERNS)[number];

/**
 * A standard fiscal year starting in `startMonth` (1-12). The year is named after the calendar year it ends in
 * (FY2027 = Apr 2026 to Mar 2027 for startMonth 4), which is the convention most Nigerian companies use.
 */
export function standardYear(fiscalYear: number, startMonth: number): PeriodDef[] {
  const startYear = startMonth === 1 ? fiscalYear : fiscalYear - 1;
  const out: PeriodDef[] = [];
  const monthStart = (i: number) => utc(startYear, startMonth - 1 + i, 1);
  out.push({ fiscalYear, kind: 'YEAR', number: 1, name: `FY${fiscalYear}`, startsOn: iso(monthStart(0)), endsOn: iso(addDays(monthStart(12), -1)) });
  for (let q = 0; q < 4; q++) {
    out.push({ fiscalYear, kind: 'QUARTER', number: q + 1, name: `FY${fiscalYear} Q${q + 1}`, startsOn: iso(monthStart(q * 3)), endsOn: iso(addDays(monthStart(q * 3 + 3), -1)) });
  }
  for (let p = 0; p < 12; p++) {
    const s = monthStart(p);
    out.push({
      fiscalYear, kind: 'PERIOD', number: p + 1,
      name: `FY${fiscalYear} ${s.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })}`,
      startsOn: iso(s), endsOn: iso(addDays(monthStart(p + 1), -1)),
    });
  }
  return out;
}

/** Retail 4-4-5 style calendar: 13-week quarters made of three periods of 4/5 weeks, 52 weeks in all. */
export function weekYear(fiscalYear: number, yearStart: string, pattern: WeekPattern): PeriodDef[] {
  const weeks = pattern.split('-').map(Number);
  const start = new Date(`${yearStart}T00:00:00Z`);
  const out: PeriodDef[] = [];
  let cursor = start;
  let n = 0;
  for (let q = 0; q < 4; q++) {
    const qStart = cursor;
    for (const w of weeks) {
      n++;
      const pEnd = addDays(cursor, w * 7 - 1);
      out.push({ fiscalYear, kind: 'PERIOD', number: n, name: `FY${fiscalYear} P${n}`, startsOn: iso(cursor), endsOn: iso(pEnd) });
      cursor = addDays(pEnd, 1);
    }
    out.push({ fiscalYear, kind: 'QUARTER', number: q + 1, name: `FY${fiscalYear} Q${q + 1}`, startsOn: iso(qStart), endsOn: iso(addDays(cursor, -1)) });
  }
  out.push({ fiscalYear, kind: 'YEAR', number: 1, name: `FY${fiscalYear}`, startsOn: iso(start), endsOn: iso(addDays(cursor, -1)) });
  return out;
}

export function validateCustom(periods: PeriodDef[]): string[] {
  const errs: string[] = [];
  const byKind = new Map<string, PeriodDef[]>();
  for (const p of periods) {
    if (p.endsOn < p.startsOn) errs.push(`${p.name}: ends before it starts`);
    byKind.set(`${p.kind}|${p.fiscalYear}`, [...(byKind.get(`${p.kind}|${p.fiscalYear}`) ?? []), p]);
  }
  for (const [k, list] of byKind) {
    const sorted = [...list].sort((a, b) => (a.startsOn < b.startsOn ? -1 : 1));
    for (let i = 1; i < sorted.length; i++) if (sorted[i]!.startsOn <= sorted[i - 1]!.endsOn) errs.push(`${k}: ${sorted[i]!.name} overlaps ${sorted[i - 1]!.name}`);
  }
  return errs;
}

/** The period of a kind that contains a date (ISO yyyy-mm-dd), if any. */
export function findPeriod<T extends { kind: string; startsOn: string; endsOn: string }>(periods: T[], kind: string, date: string): T | undefined {
  return periods.find((p) => p.kind === kind && p.startsOn <= date && date <= p.endsOn);
}
