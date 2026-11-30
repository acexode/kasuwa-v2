/** E.164 normalisation, default region Nigeria. Mirrors the SQL function kasuwa_norm_phone(); keep both in sync. */
export function normalizePhone(input: string | null | undefined): string | null {
  const raw = (input ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (raw.startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  if (digits.startsWith('0') && digits.length === 11) return `+234${digits.slice(1)}`;
  if (digits.length === 10) return `+234${digits}`;
  return `+${digits}`;
}

export function normalizeEmail(input: string | null | undefined): string | null {
  const v = (input ?? '').trim().toLowerCase();
  return v || null;
}

/** Lower-case, fold diacritics, drop punctuation, collapse spaces. */
export function normalizeName(input: string | null | undefined): string {
  return (input ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
