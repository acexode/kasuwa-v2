import { getDomain, parse } from 'tldts';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function emailDomain(email: string): string {
  return normalizeEmail(email).split('@')[1] ?? '';
}

/** Registrable domain via the public-suffix list: `mail.acme.co.uk` -> `acme.co.uk`. */
export function registrableDomain(emailOrHost: string): string | null {
  const host = emailOrHost.includes('@') ? emailDomain(emailOrHost) : emailOrHost;
  return getDomain(host) ?? null;
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && parse(emailDomain(email)).isIcann !== false;
}

const PERSONAL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'ymail.com', 'hotmail.com', 'hotmail.co.uk', 'outlook.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.net', 'mail.com', 'zoho.com', 'yandex.com',
  'qq.com', '163.com', 'rocketmail.com', 'web.de',
]);

export function isPersonalDomain(email: string): boolean {
  return PERSONAL_DOMAINS.has(emailDomain(email));
}

/** Display name for an auto-created company: `acme-industries.co.za` -> `Acme Industries`. */
export function companyNameFromDomain(domain: string): string {
  const label = domain.split('.')[0] ?? domain;
  return label.split(/[-_]/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
}

export function splitDisplayName(name: string | null | undefined, email: string): { firstName: string; lastName: string } {
  const clean = (name ?? '').trim();
  if (!clean || clean.includes('@')) {
    const local = email.split('@')[0] ?? '';
    const parts = local.split(/[._-]+/).filter(Boolean);
    const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
    return { firstName: cap(parts[0] ?? ''), lastName: parts.slice(1).map(cap).join(' ') };
  }
  const parts = clean.split(/\s+/);
  return { firstName: parts[0] ?? '', lastName: parts.slice(1).join(' ') };
}
