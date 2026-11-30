/** Holiday generation. Fixed and Easter-based Nigerian public holidays are computed; Islamic dates are entered per year. */
import { dateKey } from './business-time';

export type HolidayDef = { name: string; date: string };

/** Western Easter Sunday (anonymous Gregorian algorithm). */
export function easterSunday(year: number): { m: number; d: number } {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return { m: month, d: day };
}

const shiftDays = (y: number, m: number, d: number, n: number): { y: number; m: number; d: number; wd: number } => {
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: t.getUTCDay() };
};

/**
 * Nigerian public holidays for a year, excluding the Islamic ones (Eid al-Fitr, Eid al-Adha, Mawlid), whose dates depend on
 * moon sighting and are announced each year. A fixed holiday on a weekend is observed on the next free weekday.
 */
export function nigeriaHolidays(year: number): HolidayDef[] {
  const taken = new Set<string>();
  const out: HolidayDef[] = [];
  const add = (name: string, y: number, m: number, d: number, observeWeekend: boolean): void => {
    let t = shiftDays(y, m, d, 0);
    if (observeWeekend) while (t.wd === 0 || t.wd === 6 || taken.has(dateKey(t.y, t.m, t.d))) t = shiftDays(t.y, t.m, t.d, 1);
    taken.add(dateKey(t.y, t.m, t.d));
    out.push({ name, date: dateKey(t.y, t.m, t.d) });
  };
  const e = easterSunday(year);
  const gf = shiftDays(year, e.m, e.d, -2);
  const em = shiftDays(year, e.m, e.d, 1);
  add("New Year's Day", year, 1, 1, true);
  add('Good Friday', gf.y, gf.m, gf.d, false);
  add('Easter Monday', em.y, em.m, em.d, false);
  add("Workers' Day", year, 5, 1, true);
  add('Democracy Day', year, 6, 12, true);
  add('Independence Day', year, 10, 1, true);
  add('Christmas Day', year, 12, 25, true);
  add('Boxing Day', year, 12, 26, true);
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
