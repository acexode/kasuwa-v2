import { isValidEmail, normalizeEmail } from '../../mail-common/addresses';

export type SuppressionKind = 'unsubscribed' | 'hard_bounce' | 'soft_bounce' | 'spam_complaint' | 'crm_opt_out' | 'mailing_list';
export const SUPPRESSION_KINDS: readonly SuppressionKind[] = ['unsubscribed', 'hard_bounce', 'soft_bounce', 'spam_complaint', 'crm_opt_out', 'mailing_list'];

export type ExtractedRow = { email: string; firstName?: string; lastName?: string };
export type Extraction = { total: number; invalid: number; notOptedOut: number; duplicates: number; rows: ExtractedRow[]; emailColumn: number | null; optOutColumn: number | null; problem?: string };

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[_\-\s]+/g, ' ').trim();
// Zoho names are unverified (see zoho-presets.ts); these are guesses plus a content-based fallback.
const EMAIL_HEADERS = ['contact email', 'email', 'email address', 'e mail', 'emailid', 'email id', 'recipient email', 'recipient'];
const OPT_OUT_HEADERS = ['email opt out', 'email opt-out', 'opted out', 'unsubscribed', 'email opt out status'];
const TRUTHY = new Set(['true', 'yes', 'y', '1', 't', 'opted out', 'unsubscribed', 'checked']);

/** Finds the column holding addresses: by header name first, then the first column whose sample cells look like emails. */
export function findEmailColumn(headers: string[], sample: unknown[][]): number | null {
  const byName = headers.findIndex((h) => EMAIL_HEADERS.includes(norm(h)));
  if (byName >= 0) return byName;
  const looksLike = headers.findIndex((_, c) => sample.some((r) => /^[^\s@]+@[^\s@]+$/.test(String(r[c] ?? '').trim())));
  return looksLike >= 0 ? looksLike : null;
}

/**
 * Pulls addresses out of a Zoho list export. For `crm_opt_out` only rows flagged as opted out count; the flag column is
 * found by name. Soft bounces are extracted like the others and ignored later by the service (they are temporary).
 */
export function extractEmails(kind: SuppressionKind, headers: string[], rows: Iterable<unknown[]>, opts: { emailColumn?: number } = {}): Extraction {
  const all = [...rows];
  const emailColumn = opts.emailColumn ?? findEmailColumn(headers, all.slice(0, 50));
  const optOutColumn = kind === 'crm_opt_out' ? headers.findIndex((h) => OPT_OUT_HEADERS.includes(norm(h))) : -1;
  const out: Extraction = { total: all.length, invalid: 0, notOptedOut: 0, duplicates: 0, rows: [], emailColumn, optOutColumn: optOutColumn >= 0 ? optOutColumn : null };
  if (emailColumn === null) return { ...out, problem: 'No email column found. Name the column "Email" or choose it by hand.' };
  if (kind === 'crm_opt_out' && optOutColumn < 0) return { ...out, problem: 'No "Email Opt Out" column found in this file.' };
  const first = headers.findIndex((h) => norm(h) === 'first name');
  const last = headers.findIndex((h) => norm(h) === 'last name');
  const seen = new Set<string>();
  for (const r of all) {
    if (kind === 'crm_opt_out' && !TRUTHY.has(norm(r[optOutColumn]))) { out.notOptedOut++; continue; }
    const email = normalizeEmail(String(r[emailColumn] ?? ''));
    if (!isValidEmail(email)) { out.invalid++; continue; }
    if (seen.has(email)) { out.duplicates++; continue; }
    seen.add(email);
    out.rows.push({ email, firstName: first >= 0 ? String(r[first] ?? '').trim() || undefined : undefined, lastName: last >= 0 ? String(r[last] ?? '').trim() || undefined : undefined });
  }
  return out;
}
