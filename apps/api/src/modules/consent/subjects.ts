import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { ConsentChannel } from './consent.port';
import { PHONE_CHANNELS } from './consent.port';
import { normaliseE164 } from './phone';

export const SUBJECT_TYPES = ['person', 'lead', 'contact_point'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

/** Salted hash kept in place of an address after an erasure: an opt-out stays enforceable without keeping the address. */
export const hashContactPoint = (tenantId: string, point: string): string => `h:${createHash('sha256').update(`${tenantId}:${point}`).digest('hex').slice(0, 40)}`;

/** Normalised email (lower-case) or E.164 phone for the channel; null when it cannot be one. */
export function normaliseContactPoint(raw: string, channel: ConsentChannel | 'ALL', defaultCountry: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const phone = channel === 'ALL' ? !v.includes('@') : (PHONE_CHANNELS as readonly string[]).includes(channel);
  if (phone) return normaliseE164(v, defaultCountry)?.e164 ?? null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v.toLowerCase() : null;
}

/** `a, b, c` for an IN list; callers must guard against an empty list. */
export const sqlTexts = (values: string[]): SQL => sql.join(values.map((v) => sql`${v}`), sql`, `);
export const sqlUuids = (values: string[]): SQL => sql.join(values.map((v) => sql`${v}::uuid`), sql`, `);
