import type { FormField } from '@kasuwa/shared';

export type Audience = 'lead' | 'contact' | 'lead_and_contact';
export type Notice = { lawfulBasis: string; version?: string; text?: string };
export type Brand = { eyebrow?: string; headline?: string; button?: string; color?: string };
export type FormSettings = { successMessage?: string; redirectUrl?: string; eventId?: string; captcha?: { provider: string }; audience?: Audience; privacyNotice?: Notice; purpose?: 'lead_capture' | 'survey'; brand?: Brand };
export type Form = { id: string; name: string; slug: string; status: string; target: string; fields: FormField[]; settings: FormSettings; submitCount: number };

/** A form saved before audiences existed keeps what its target did: contact forms make contacts, the rest leads. */
export const audienceOf = (f: Pick<Form, 'target' | 'settings'>): Audience => f.settings?.audience ?? (f.target === 'contact' ? 'contact' : 'lead');

export const slugify = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

export const keyOf = (label: string, taken: string[]): string => {
  const base = label.replace(/[^A-Za-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ?? '').toUpperCase()).replace(/^[^A-Za-z]+/, '') || 'field';
  const k = base.charAt(0).toLowerCase() + base.slice(1);
  let n = 1;
  let out = k.slice(0, 36);
  while (taken.includes(out)) out = `${k.slice(0, 34)}${++n}`;
  return out;
};

export const MAPS = ['firstName', 'lastName', 'fullName', 'email', 'phone', 'company', 'jobTitle', 'city', 'custom'] as const;
export const BASES = ['CONSENT', 'CONTRACT', 'LEGAL_OBLIGATION', 'VITAL_INTERESTS', 'PUBLIC_TASK', 'LEGITIMATE_INTEREST'] as const;
