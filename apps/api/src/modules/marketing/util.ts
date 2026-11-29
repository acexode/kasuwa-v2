import { sql } from 'drizzle-orm';
import { row, type DbService } from '../../core/db/db.service';
import { notFound } from '../../core/http/problem';

type Json = Record<string, unknown> | null | undefined;

export const primaryEmail = (emails: Json): string | null => {
  const e = emails?.primaryEmail;
  return typeof e === 'string' && e.includes('@') ? e.trim().toLowerCase() : null;
};

/** Digits-only international number for the primary phone, or null. Falls back to the calling code `+234` style on the record. */
export function primaryPhone(phones: Json): string | null {
  const num = phones?.primaryPhoneNumber;
  if (typeof num !== 'string' || !num.trim()) return null;
  return normalisePhone(num, typeof phones?.primaryPhoneCallingCode === 'string' ? phones.primaryPhoneCallingCode : undefined);
}

/** `+234 803 123 4567` / `0803...` (with calling code) / `2348031234567` all become `2348031234567`. */
export function normalisePhone(raw: string, callingCode?: string): string | null {
  let digits = raw.replace(/[^\d+]/g, '');
  const cc = (callingCode ?? '').replace(/\D/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (cc && digits.startsWith('0')) digits = cc + digits.slice(1);
  else if (cc && !digits.startsWith(cc)) digits = cc + digits;
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** Tenants are addressed publicly by slug (forms, landing pages). */
export async function tenantBySlug(db: DbService, slug: string): Promise<{ id: string; name: string; currency: string }> {
  const t = await row<{ id: string; name: string; default_currency: string }>(db.ownerDb, sql`select id, name, default_currency from tenant where slug = ${slug} and status = 'active'`);
  if (!t) throw notFound('Not found');
  return { id: t.id, name: t.name, currency: t.default_currency };
}

export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const addMinutes = (d: Date, m: number): Date => new Date(d.getTime() + m * 60_000);

/** The local `HH:MM` of `at` in a time zone, as minutes since midnight. */
export function localMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(at);
  const h = Number(parts.find((p) => p.type === 'hour')!.value) % 24;
  return h * 60 + Number(parts.find((p) => p.type === 'minute')!.value);
}

const toMin = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** When `at` falls in quiet hours (which may wrap midnight), returns the first moment sending is allowed again; else null. */
export function quietHoursEnd(at: Date, q: { start: string; end: string; timeZone: string } | undefined): Date | null {
  if (!q) return null;
  const now = localMinutes(at, q.timeZone);
  const [s, e] = [toMin(q.start), toMin(q.end)];
  const inside = s <= e ? now >= s && now < e : now >= s || now < e;
  if (!inside) return null;
  const wait = (e - now + 1440) % 1440;
  return addMinutes(at, wait === 0 ? 1 : wait);
}

const weekdayIn = (at: Date, timeZone: string): number => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(at));

/** When `at` is outside a sending window (local hours, optionally weekdays only), returns the next moment it opens; else null. Steps in 15-minute hops, at most two weeks ahead. */
export function sendWindowOpening(at: Date, w: { start: string; end: string; timeZone: string; weekdaysOnly: boolean } | undefined): Date | null {
  if (!w) return null;
  const [s, e] = [toMin(w.start), toMin(w.end)];
  const open = (d: Date): boolean => {
    const m = localMinutes(d, w.timeZone);
    const day = weekdayIn(d, w.timeZone);
    return (!w.weekdaysOnly || (day >= 1 && day <= 5)) && (s <= e ? m >= s && m < e : m >= s || m < e);
  };
  if (open(at)) return null;
  for (let i = 1; i <= 14 * 96; i++) {
    const d = addMinutes(at, i * 15);
    if (open(d)) return d;
  }
  return null;
}
