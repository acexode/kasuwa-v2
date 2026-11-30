import type { FieldMetadata, FieldType } from '@/lib/contracts';

/** Field types the grid can edit inline. Everything else opens the record panel. */
export const INLINE_EDITABLE: ReadonlySet<FieldType> = new Set<FieldType>([
  'TEXT', 'NUMBER', 'NUMERIC', 'RATING', 'BOOLEAN', 'DATE', 'DATE_TIME', 'SELECT', 'MULTI_SELECT', 'CURRENCY', 'FULL_NAME', 'EMAILS', 'PHONES', 'LINKS',
]);

export const isEditable = (f: FieldMetadata): boolean => !f.isSystem && INLINE_EDITABLE.has(f.type);

const SYSTEM_READONLY = new Set(['id', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'deletedAt']);
export const isReadOnlyField = (f: FieldMetadata): boolean => SYSTEM_READONLY.has(f.apiName) || f.type === 'FORMULA' || f.type === 'POSITION';

/** Text the editor starts with for a value. */
export function toEditText(field: FieldMetadata, value: unknown): string {
  if (value === null || value === undefined) return '';
  const o = value as Record<string, unknown>;
  switch (field.type) {
    case 'CURRENCY': {
      const minor = String(o.amountMinor ?? '');
      if (!/^-?\d+$/.test(minor)) return '';
      const neg = minor.startsWith('-');
      const d = (neg ? minor.slice(1) : minor).padStart(3, '0');
      return `${neg ? '-' : ''}${d.slice(0, -2)}.${d.slice(-2)}`.replace(/\.00$/, '');
    }
    case 'EMAILS': return String(o.primaryEmail ?? '');
    case 'PHONES': return String(o.primaryPhoneNumber ?? '');
    case 'LINKS': return String(o.primaryLinkUrl ?? '');
    case 'FULL_NAME': return [o.firstName, o.lastName].filter(Boolean).join(' ');
    default: return String(value);
  }
}

export type EditResult = { ok: true; value: unknown } | { ok: false; error: string };

/** Converts editor text back into the stored value, keeping untouched sub-fields (extra emails, currency code...). */
export function fromEditText(field: FieldMetadata, text: string, previous: unknown, currency = 'NGN'): EditResult {
  const t = text.trim();
  const prev = (previous && typeof previous === 'object' ? previous : {}) as Record<string, unknown>;
  switch (field.type) {
    case 'TEXT': return { ok: true, value: t === '' ? null : text };
    case 'NUMBER': case 'RATING': {
      if (t === '') return { ok: true, value: null };
      const n = Number(t.replace(/,/g, ''));
      return Number.isInteger(n) ? { ok: true, value: n } : { ok: false, error: 'whole number' };
    }
    case 'NUMERIC': {
      if (t === '') return { ok: true, value: null };
      const n = Number(t.replace(/,/g, ''));
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: 'number' };
    }
    case 'CURRENCY': {
      if (t === '') return { ok: true, value: null };
      const m = /^(-?)(\d*)(?:\.(\d{0,2})\d*)?$/.exec(t.replace(/[,\s]/g, ''));
      if (!m || (m[2] === '' && !m[3])) return { ok: false, error: 'amount' };
      const minor = `${m[1]}${(m[2] || '0') + (m[3] ?? '').padEnd(2, '0')}`.replace(/^(-?)0+(?=\d)/, '$1');
      return { ok: true, value: { amountMinor: minor, currencyCode: (prev.currencyCode as string) || currency } };
    }
    case 'EMAILS':
      if (t === '') return { ok: true, value: null };
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? { ok: true, value: { ...prev, primaryEmail: t.toLowerCase(), additionalEmails: (prev.additionalEmails as string[]) ?? [] } } : { ok: false, error: 'email' };
    case 'PHONES':
      if (t === '') return { ok: true, value: null };
      return /^\+?[\d\s().-]{7,20}$/.test(t) ? { ok: true, value: { ...prev, primaryPhoneNumber: t, additionalPhones: (prev.additionalPhones as unknown[]) ?? [] } } : { ok: false, error: 'phone' };
    case 'LINKS':
      return t === '' ? { ok: true, value: null } : { ok: true, value: { ...prev, primaryLinkUrl: t, secondaryLinks: (prev.secondaryLinks as unknown[]) ?? [] } };
    case 'FULL_NAME': {
      const i = t.lastIndexOf(' ');
      return { ok: true, value: i < 0 ? { firstName: t, lastName: '' } : { firstName: t.slice(0, i).trim(), lastName: t.slice(i + 1).trim() } };
    }
    default: return { ok: true, value: t === '' ? null : t };
  }
}
