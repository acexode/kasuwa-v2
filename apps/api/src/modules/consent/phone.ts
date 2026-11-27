/** E.164 normalisation and country lookup. Covers Africa-first calling codes; extend the table as markets are added. */

/** ISO country -> calling code (digits, no plus). */
export const CALLING_CODES: Record<string, string> = {
  NG: '234', GH: '233', KE: '254', ZA: '27', TZ: '255', UG: '256', RW: '250', ET: '251', SN: '221', CI: '225',
  CM: '237', EG: '20', MA: '212', DZ: '213', TN: '216', ZM: '260', ZW: '263', BW: '267', NA: '264', MZ: '258',
  AO: '244', BJ: '229', TG: '228', ML: '223', BF: '226', NE: '227', SL: '232', LR: '231', GM: '220', MW: '265',
  GB: '44', FR: '33', DE: '49', US: '1', IN: '91', AE: '971',
};

/** Calling codes sorted longest first so "+2348..." never matches a shorter prefix by accident. */
const BY_LENGTH = Object.entries(CALLING_CODES).sort((a, b) => b[1].length - a[1].length);

export type E164 = { e164: string; country: string | null };

/**
 * Normalises a phone number to E.164. Accepts "+234 803 123 4567", "0803 123 4567" (national, using
 * `defaultCountry`), "00234..." and bare international digits. Returns null when it cannot be a valid number.
 */
export function normaliseE164(raw: string | null | undefined, defaultCountry = 'NG'): E164 | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  let digits = trimmed.replace(/[^\d]/g, '');
  if (!digits) return null;
  const explicitPlus = trimmed.startsWith('+');
  const dial = CALLING_CODES[defaultCountry];
  if (explicitPlus) {
    // already international
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && dial) {
    digits = dial + digits.slice(1);
  } else if (dial && !startsWithKnownCode(digits) && digits.length <= 10) {
    digits = dial + digits;
  } else if (dial && digits.startsWith(dial)) {
    // bare international digits for the default country
  } else if (!startsWithKnownCode(digits)) {
    return null;
  }
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null;
  return { e164: `+${digits}`, country: countryOf(`+${digits}`) };
}

const startsWithKnownCode = (digits: string): boolean => BY_LENGTH.some(([, code]) => digits.startsWith(code));

/** Country for an E.164 number (longest calling-code match; ambiguous shared codes resolve to the table order). */
export function countryOf(e164: string): string | null {
  const digits = e164.replace(/\D/g, '');
  const hit = BY_LENGTH.find(([, code]) => digits.startsWith(code));
  return hit ? hit[0] : null;
}

/** Every phone number held in a PHONES field value, normalised. */
export function phonesOf(value: unknown, defaultCountry = 'NG'): string[] {
  if (!value || typeof value !== 'object') return [];
  const v = value as {
    primaryPhoneNumber?: string | null; primaryPhoneCallingCode?: string | null; primaryPhoneCountryCode?: string | null;
    additionalPhones?: { number: string; callingCode?: string | null; countryCode?: string | null }[];
  };
  const out = new Set<string>();
  const add = (num?: string | null, calling?: string | null, country?: string | null): void => {
    if (!num) return;
    const withCode = calling && !num.trim().startsWith('+') && !num.trim().startsWith('0') ? `${calling.startsWith('+') ? '' : '+'}${calling}${num}` : num;
    const n = normaliseE164(calling && num.trim().startsWith('0') ? `${calling.startsWith('+') ? '' : '+'}${calling}${num.replace(/^0+/, '')}` : withCode, country && CALLING_CODES[country] ? country : defaultCountry);
    if (n) out.add(n.e164);
  };
  add(v.primaryPhoneNumber, v.primaryPhoneCallingCode, v.primaryPhoneCountryCode);
  for (const p of v.additionalPhones ?? []) add(p.number, p.callingCode, p.countryCode);
  return [...out];
}

/** Every email address in an EMAILS field value, lower-cased. */
export function emailsOf(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  const v = value as { primaryEmail?: string | null; additionalEmails?: string[] };
  return [v.primaryEmail, ...(v.additionalEmails ?? [])].filter((e): e is string => !!e && !!e.trim()).map((e) => e.trim().toLowerCase());
}
