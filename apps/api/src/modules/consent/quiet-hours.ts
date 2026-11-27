/** Quiet hours: the local-time window in which marketing and service contact by phone channels is not allowed. */

export type QuietWindow = { start: string; end: string; timeZone: string };

export const DEFAULT_QUIET_START = '08:00';
export const DEFAULT_QUIET_END = '20:00';

/** Default IANA time zone per country (single-zone approximation for multi-zone countries). */
export const COUNTRY_TIME_ZONES: Record<string, string> = {
  NG: 'Africa/Lagos', GH: 'Africa/Accra', KE: 'Africa/Nairobi', ZA: 'Africa/Johannesburg', TZ: 'Africa/Dar_es_Salaam',
  UG: 'Africa/Kampala', RW: 'Africa/Kigali', ET: 'Africa/Addis_Ababa', SN: 'Africa/Dakar', CI: 'Africa/Abidjan',
  CM: 'Africa/Douala', EG: 'Africa/Cairo', MA: 'Africa/Casablanca', DZ: 'Africa/Algiers', TN: 'Africa/Tunis',
  ZM: 'Africa/Lusaka', ZW: 'Africa/Harare', BW: 'Africa/Gaborone', NA: 'Africa/Windhoek', MZ: 'Africa/Maputo',
  AO: 'Africa/Luanda', GB: 'Europe/London', FR: 'Europe/Paris', DE: 'Europe/Berlin', US: 'America/New_York',
  IN: 'Asia/Kolkata', AE: 'Asia/Dubai',
};

/** Tenant overrides: `{ NG: { start: '09:00', end: '18:00' } }`; `timeZone` optional. Country `*` applies to all. */
export type QuietHoursOverrides = Record<string, { start?: string; end?: string; timeZone?: string }>;

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isHhmm = (s: string): boolean => HHMM.test(s);
const minutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export function windowFor(country: string | null, overrides: QuietHoursOverrides, fallbackZone: string): QuietWindow {
  const o = { ...(overrides['*'] ?? {}), ...(country ? overrides[country] ?? {} : {}) };
  const zone = o.timeZone ?? (country ? COUNTRY_TIME_ZONES[country] : undefined) ?? fallbackZone;
  const start = o.start && isHhmm(o.start) ? o.start : DEFAULT_QUIET_START;
  const end = o.end && isHhmm(o.end) ? o.end : DEFAULT_QUIET_END;
  return { start, end, timeZone: zone };
}

/** Wall-clock parts of `at` in a zone. */
function localParts(at: Date, timeZone: string): { y: number; mo: number; d: number; h: number; mi: number } {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute) };
}

/** The instant at which the wall clock in `timeZone` reads y-mo-d hh:mm (search around a UTC guess; DST-safe enough for 1-minute steps). */
function zonedInstant(y: number, mo: number, d: number, hhmm: string, timeZone: string): Date {
  const target = Date.UTC(y, mo - 1, d, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)));
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(guess), timeZone);
    const seen = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
    guess += target - seen;
  }
  return new Date(guess);
}

export type QuietDecision = { inQuietHours: boolean; nextAllowedAt: Date | null; window: QuietWindow };

/** Allowed contact window is [start, end) local time. Outside it, `nextAllowedAt` is the next opening instant. */
export function checkQuietHours(at: Date, win: QuietWindow): QuietDecision {
  const p = localParts(at, win.timeZone);
  const now = p.h * 60 + p.mi;
  const s = minutes(win.start);
  const e = minutes(win.end);
  const open = s <= e ? now >= s && now < e : now >= s || now < e;
  if (open) return { inQuietHours: false, nextAllowedAt: null, window: win };
  // Opening instant: today if we are before it, tomorrow otherwise.
  const base = new Date(Date.UTC(p.y, p.mo - 1, p.d));
  if (now >= s) base.setUTCDate(base.getUTCDate() + 1);
  const next = zonedInstant(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), win.start, win.timeZone);
  return { inQuietHours: true, nextAllowedAt: next, window: win };
}
