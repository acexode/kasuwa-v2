/** Phone helpers: normalise to E.164 and find the destination country. Calling codes cover our target markets. */
const CALLING_CODES: [string, string][] = [
  ['234', 'NG'], ['233', 'GH'], ['254', 'KE'], ['255', 'TZ'], ['256', 'UG'], ['250', 'RW'], ['251', 'ET'], ['27', 'ZA'],
  ['221', 'SN'], ['225', 'CI'], ['237', 'CM'], ['229', 'BJ'], ['228', 'TG'], ['20', 'EG'], ['212', 'MA'], ['44', 'GB'],
  ['33', 'FR'], ['49', 'DE'], ['91', 'IN'], ['971', 'AE'], ['1', 'US'],
];

const CALLING_BY_COUNTRY = new Map(CALLING_CODES.map(([c, k]) => [k, c]));

/** `0803 123 4567` -> `+2348031234567`; already-international numbers are kept; returns null when it cannot be a phone number. */
export function normalizePhone(raw: string, defaultCountry = 'NG'): string | null {
  let s = raw.trim();
  if (!s) return null;
  const plus = s.startsWith('+') || s.startsWith('00');
  s = s.replace(/\D/g, '');
  if (s.startsWith('00') && !raw.trim().startsWith('+')) s = s.slice(2);
  if (!plus) {
    if (s.startsWith('0')) s = (CALLING_BY_COUNTRY.get(defaultCountry) ?? '234') + s.slice(1);
    else if (s.length <= 10) s = (CALLING_BY_COUNTRY.get(defaultCountry) ?? '234') + s;
  }
  if (s.length < 8 || s.length > 15) return null;
  return `+${s}`;
}

export function countryOf(e164: string): string {
  const d = e164.replace(/\D/g, '');
  for (const [code, country] of [...CALLING_CODES].sort((a, b) => b[0].length - a[0].length)) if (d.startsWith(code)) return country;
  return 'ZZ';
}

/** Digits only, last 9, for loose matching between stored contact numbers and inbound senders. */
export const phoneKey = (raw: string): string => raw.replace(/\D/g, '').slice(-9);
