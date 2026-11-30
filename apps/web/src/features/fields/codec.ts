import type { FieldMetadata } from '@/lib/contracts';

/** Pure conversions between what an editor holds (strings) and what the API stores. Exported for tests. */

type Probe = Pick<FieldMetadata, 'type' | 'isSystem' | 'settings' | 'relation' | 'apiName'>;
export type Decoded = { ok: true; value: unknown } | { ok: false; error: 'number' | 'integer' | 'email' | 'phone' | 'json' | 'coordinates' };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** Types a user may edit inline. System, computed and structural types are display-only. */
const READ_ONLY_TYPES = new Set(['ACTOR', 'FORMULA', 'POSITION', 'UUID', 'FILES', 'MORPH_RELATION']);
export const isFieldEditable = (f: Probe): boolean => !f.isSystem && !READ_ONLY_TYPES.has(f.type);

// ---- multi-value composites: first entry is the primary ----

export const emailsToList = (v: unknown): string[] => {
  const o = obj(v);
  return [s(o.primaryEmail), ...(Array.isArray(o.additionalEmails) ? o.additionalEmails.map(s) : [])].filter(Boolean);
};
export function listToEmails(list: string[], prev: unknown): unknown {
  const items = list.map((x) => x.trim()).filter(Boolean);
  if (!items.length) return null;
  return { ...obj(prev), primaryEmail: items[0], additionalEmails: items.slice(1) };
}

export const phonesToList = (v: unknown): string[] => {
  const o = obj(v);
  const extra = Array.isArray(o.additionalPhones) ? o.additionalPhones.map((p) => s(obj(p).number)) : [];
  return [s(o.primaryPhoneNumber), ...extra].filter(Boolean);
};
export function listToPhones(list: string[], prev: unknown): unknown {
  const items = list.map((x) => x.trim()).filter(Boolean);
  if (!items.length) return null;
  const old = obj(prev);
  const keep = new Map((Array.isArray(old.additionalPhones) ? old.additionalPhones : []).map((p) => [s(obj(p).number), obj(p)]));
  return { ...old, primaryPhoneNumber: items[0], additionalPhones: items.slice(1).map((n) => ({ ...(keep.get(n) ?? {}), number: n })) };
}

export const linksToList = (v: unknown): string[] => {
  const o = obj(v);
  const extra = Array.isArray(o.secondaryLinks) ? o.secondaryLinks.map((l) => s(obj(l).url)) : [];
  return [s(o.primaryLinkUrl), ...extra].filter(Boolean);
};
export function listToLinks(list: string[], prev: unknown): unknown {
  const items = list.map((x) => x.trim()).filter(Boolean);
  if (!items.length) return null;
  const old = obj(prev);
  const labels = new Map((Array.isArray(old.secondaryLinks) ? old.secondaryLinks : []).map((l) => [s(obj(l).url), s(obj(l).label)]));
  return { ...old, primaryLinkUrl: items[0], secondaryLinks: items.slice(1).map((url) => ({ url, label: labels.get(url) || null })) };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[\d\s().-]{7,20}$/;

/** Validates one list entry for the type; `null` means fine. */
export function listEntryError(type: 'EMAILS' | 'PHONES' | 'LINKS', entry: string): 'email' | 'phone' | null {
  const t = entry.trim();
  if (!t) return null;
  if (type === 'EMAILS') return EMAIL.test(t) ? null : 'email';
  if (type === 'PHONES') return PHONE.test(t) ? null : 'phone';
  return null;
}

// ---- address ----

export const ADDRESS_PARTS = ['street1', 'street2', 'city', 'lga', 'state', 'postcode', 'country'] as const;

export function toAddress(parts: Record<string, string>, prev: unknown): unknown {
  const clean = Object.fromEntries(ADDRESS_PARTS.map((k) => [k, (parts[k] ?? '').trim() || null]));
  if (Object.values(clean).every((x) => x === null)) return null;
  return { ...obj(prev), ...clean };
}

// ---- text-draft types ----

export function toDraft(field: Probe, value: unknown): string {
  switch (field.type) {
    case 'RICH_TEXT': return s(obj(value).markdown ?? (typeof value === 'string' ? value : ''));
    case 'ARRAY': return Array.isArray(value) ? value.map(s).join(', ') : '';
    case 'RAW_JSON': return value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    case 'GEOLOCATION': {
      const g = obj(value);
      return typeof g.lat === 'number' && typeof g.lng === 'number' ? `${g.lat}, ${g.lng}` : '';
    }
    case 'DATE_TIME': return value ? new Date(s(value)).toISOString().slice(0, 16) : '';
    default: return s(value);
  }
}

export function fromDraft(field: Probe, draft: string, prev: unknown): Decoded {
  const t = draft.trim();
  switch (field.type) {
    case 'TEXT': return { ok: true, value: t === '' ? null : draft };
    case 'NUMBER': {
      if (t === '') return { ok: true, value: null };
      const n = Number(t.replace(/,/g, ''));
      if (!Number.isFinite(n)) return { ok: false, error: 'number' };
      const kind = (field.settings as { kind?: string } | null)?.kind;
      return (kind === 'int' || kind === 'bigint') && !Number.isInteger(n) ? { ok: false, error: 'integer' } : { ok: true, value: n };
    }
    case 'NUMERIC': {
      if (t === '') return { ok: true, value: null };
      const n = Number(t.replace(/,/g, ''));
      return Number.isFinite(n) ? { ok: true, value: t.replace(/,/g, '') } : { ok: false, error: 'number' };
    }
    case 'DURATION': {
      if (t === '') return { ok: true, value: null };
      const n = Number(t);
      return Number.isFinite(n) && n >= 0 ? { ok: true, value: n } : { ok: false, error: 'number' };
    }
    case 'RICH_TEXT': return { ok: true, value: t === '' ? null : { ...obj(prev), markdown: draft } };
    case 'ARRAY': return { ok: true, value: t === '' ? null : t.split(',').map((x) => x.trim()).filter(Boolean) };
    case 'RAW_JSON': {
      if (t === '') return { ok: true, value: null };
      try { return { ok: true, value: JSON.parse(t) }; } catch { return { ok: false, error: 'json' }; }
    }
    case 'GEOLOCATION': {
      if (t === '') return { ok: true, value: null };
      const m = /^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/.exec(t);
      const lat = m ? Number(m[1]) : NaN;
      const lng = m ? Number(m[2]) : NaN;
      return m && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { ok: true, value: { ...obj(prev), lat, lng } } : { ok: false, error: 'coordinates' };
    }
    default: return { ok: true, value: t === '' ? null : draft };
  }
}

/** Splits a typed name for a new record's label field: "Ada Obi" -> first "Ada", last "Obi". */
export function nameToLabelValue(type: string, name: string): unknown {
  if (type !== 'FULL_NAME') return name;
  const t = name.trim();
  const i = t.lastIndexOf(' ');
  return i < 0 ? { firstName: t, lastName: '' } : { firstName: t.slice(0, i).trim(), lastName: t.slice(i + 1).trim() };
}

export const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
