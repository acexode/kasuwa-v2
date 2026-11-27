/** Normalises a dialled or caller number to E.164 (`+2348031234567`). Returns null when it cannot be a phone number. */
export function normalizeNumber(raw: string | null | undefined, defaultCallingCode = '234'): string | null {
  if (!raw) return null;
  let s = raw.trim().replace(/[\s().-]/g, '');
  if (!/^\+?\d{6,15}$|^00\d{6,15}$/.test(s)) return null;
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (s.startsWith('+')) return s;
  // A national number starts with a single trunk zero; anything else is assumed to already carry its calling code.
  if (s.startsWith('0')) return `+${defaultCallingCode}${s.slice(1)}`;
  return `+${s}`;
}

/** Last 9 digits: tolerant match key for numbers stored without a country code. */
export const numberTail = (n: string): string => n.replace(/\D/g, '').slice(-9);

/** Canonical JSON (sorted keys) so a signature does not depend on the sender's key order or whitespace. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}
