const LEGAL_SUFFIXES = new Set([
  'ltd', 'limited', 'plc', 'inc', 'incorporated', 'llc', 'llp', 'gmbh', 'sa', 'sarl', 'nig', 'nigeria', 'ng', 'co', 'company', 'corp', 'corporation', 'group', 'holdings',
  'pty', 'bv', 'ag', 'the',
]);

/** Lower-cases, strips punctuation and legal suffixes so "Dangote Industries Ltd." and "dangote industries" compare equal. */
export function normaliseCompanyName(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const kept = words.filter((w) => !LEGAL_SUFFIXES.has(w));
  return (kept.length ? kept : words).join(' ');
}

/** `https://www.Acme.com/path` or `jane@acme.com` -> `acme.com`; personal mail domains are ignored (they identify nobody). */
const FREE_MAIL = new Set(['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com', 'proton.me', 'protonmail.com', 'live.com', 'aol.com', 'yahoo.co.uk']);
export function domainOf(input: string | null | undefined): string | null {
  if (!input) return null;
  let host = input.trim().toLowerCase();
  if (host.includes('@')) host = host.slice(host.lastIndexOf('@') + 1);
  else host = host.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0]!;
  host = host.replace(/^www\./, '').replace(/:\d+$/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || FREE_MAIL.has(host)) return null;
  return host;
}

export type CustomerIdentity = { name: string; domain: string | null };

export function sameCustomer(a: CustomerIdentity, b: CustomerIdentity): boolean {
  if (a.domain && b.domain && a.domain === b.domain) return true;
  const na = normaliseCompanyName(a.name);
  const nb = normaliseCompanyName(b.name);
  return na.length > 0 && na === nb;
}

/** First significant word, used to narrow the SQL candidate set before the exact comparison above. */
export function searchToken(name: string): string {
  return normaliseCompanyName(name).split(' ')[0] ?? '';
}
