import type { FieldType } from '@kasuwa/shared';
import type { FieldMeta } from '../common/records-gateway';

export type CoerceOptions = {
  /** How ambiguous dd/mm/yyyy dates are read. Default DMY. */
  dateFormat?: 'DMY' | 'MDY';
  defaultCurrency?: string;
  /** Maximum currency exponent (NGN has 2). */
  currencyExponent?: number;
  /** Resolves a relation cell (label, email...) to a record id. */
  resolveRelation?: (field: FieldMeta, raw: string) => string | null | undefined;
};

export type Coerced = { ok: true; value: unknown } | { ok: false; error: string };
const ok = (value: unknown): Coerced => ({ ok: true, value });
const bad = (error: string): Coerced => ({ ok: false, error });

export const NON_IMPORTABLE: ReadonlySet<FieldType> = new Set<FieldType>(['ACTOR', 'FILES', 'POSITION', 'FORMULA', 'MORPH_RELATION']);
export const isImportable = (f: FieldMeta) => !f.isSystem && !NON_IMPORTABLE.has(f.type);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRUE = new Set(['true', 'yes', 'y', '1', 't']);
const FALSE = new Set(['false', 'no', 'n', '0', 'f']);

function str(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  return String(v).trim();
}

export function parseNumber(s: string): number | null {
  const t = s.replace(/[,\s_]/g, '').replace(/^[^\d.\-+]+/, '');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  return Number(t);
}

/** Parses dates into YYYY-MM-DD. Accepts ISO, dd/mm/yyyy (or mm/dd) and JS Dates (Excel). */
export function parseDate(v: unknown, fmt: 'DMY' | 'MDY' = 'DMY'): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = str(v);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
  let y: number, mo: number, d: number;
  if (m) { y = +m[1]!; mo = +m[2]!; d = +m[3]!; }
  else if ((m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/.exec(s))) {
    const a = +m[1]!, b = +m[2]!;
    [d, mo] = fmt === 'DMY' ? [a, b] : [b, a];
    y = +m[3]!;
    if (y < 100) y += y < 70 ? 2000 : 1900;
  } else return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

function parseDateTime(v: unknown, fmt: 'DMY' | 'MDY'): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  const s = str(v);
  if (/^\d{4}-\d{2}-\d{2}T/.test(s) || /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) {
    const t = Date.parse(s.includes('T') ? s : s.replace(' ', 'T') + (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? '' : 'Z'));
    return Number.isNaN(t) ? null : new Date(t).toISOString();
  }
  const d = parseDate(s, fmt);
  return d ? `${d}T00:00:00.000Z` : null;
}

function majorToMinor(s: string, exponent: number): string | null {
  const t = s.replace(/[,\s_]/g, '');
  const m = /^(-?)(\d*)\.?(\d*)$/.exec(t);
  if (!m || (m[2] === '' && m[3] === '')) return null;
  const frac = (m[3] ?? '').padEnd(exponent, '0').slice(0, exponent);
  const digits = `${m[2] || '0'}${frac}`.replace(/^0+(?=\d)/, '');
  return `${m[1]}${digits}`;
}

export function minorToMajor(minor: string, exponent = 2): string {
  const neg = minor.startsWith('-');
  const d = (neg ? minor.slice(1) : minor).padStart(exponent + 1, '0');
  const whole = d.slice(0, d.length - exponent);
  const frac = d.slice(d.length - exponent);
  return `${neg ? '-' : ''}${whole}${exponent ? '.' + frac : ''}`;
}

function splitList(s: string): string[] {
  return s.split(/[;,|]/).map((x) => x.trim()).filter(Boolean);
}

/** Matches a select option by value or label, case-insensitively. */
function matchOption(f: FieldMeta, raw: string): string | null {
  const needle = raw.trim().toLowerCase();
  const o = (f.options ?? []).find((x) => x.value.toLowerCase() === needle || x.label.toLowerCase() === needle);
  return o ? o.value : null;
}

const sub = (input: unknown): Record<string, string> | null =>
  input !== null && typeof input === 'object' && !(input instanceof Date) ? (input as Record<string, string>) : null;

/**
 * Converts raw cell input into the stored value for a field.
 * `input` is a scalar for a column mapped to the whole field, or `{ subfield: scalar }` when columns map to sub-fields.
 * Empty input yields `null`.
 */
export function coerceField(field: FieldMeta, input: unknown, opts: CoerceOptions = {}): Coerced {
  const parts = sub(input);
  const raw = parts ? '' : str(input);
  if (!parts && raw === '') return ok(null);
  const exp = opts.currencyExponent ?? 2;

  switch (field.type) {
    case 'TEXT': return ok(raw);
    case 'UUID': return UUID_RE.test(raw) ? ok(raw.toLowerCase()) : bad('Not a valid UUID');
    case 'RICH_TEXT': return ok({ markdown: raw, blocknote: null });
    case 'NUMBER':
    case 'RATING':
    case 'NUMERIC': {
      const n = parseNumber(raw);
      if (n === null) return bad('Not a number');
      if (field.type !== 'NUMERIC' && !Number.isInteger(n)) return bad('Must be a whole number');
      if (field.type === 'RATING' && (n < 1 || n > 5)) return bad('Rating must be between 1 and 5');
      return ok(n);
    }
    case 'BOOLEAN': {
      const l = raw.toLowerCase();
      return TRUE.has(l) ? ok(true) : FALSE.has(l) ? ok(false) : bad('Not a yes/no value');
    }
    case 'DATE': { const d = parseDate(input, opts.dateFormat); return d ? ok(d) : bad('Not a valid date'); }
    case 'DATE_TIME': { const d = parseDateTime(input, opts.dateFormat ?? 'DMY'); return d ? ok(d) : bad('Not a valid date and time'); }
    case 'SELECT': { const v = matchOption(field, raw); return v ? ok(v) : bad(`"${raw}" is not an option`); }
    case 'MULTI_SELECT': {
      const vals: string[] = [];
      for (const part of splitList(raw)) {
        const v = matchOption(field, part);
        if (!v) return bad(`"${part}" is not an option`);
        if (!vals.includes(v)) vals.push(v);
      }
      return ok(vals);
    }
    case 'ARRAY': return ok(splitList(raw));
    case 'RAW_JSON': try { return ok(JSON.parse(raw)); } catch { return bad('Not valid JSON'); }
    case 'CURRENCY': {
      let amount = parts?.amountMinor !== undefined ? str(parts.amountMinor) : parts?.amount !== undefined ? str(parts.amount) : raw;
      let code = parts?.currencyCode ? str(parts.currencyCode).toUpperCase() : '';
      if (!amount) return ok(null);
      const m = /^([A-Za-z]{3})\s*(.+)$|^(.+?)\s*([A-Za-z]{3})$/.exec(amount);
      if (m && !parts) { code = (m[1] ?? m[4])!.toUpperCase(); amount = (m[2] ?? m[3])!; }
      else if (/^[^\d\-+.]*₦/.test(amount)) { code = code || 'NGN'; amount = amount.replace(/[^\d.\-,]/g, ''); }
      code = code || opts.defaultCurrency || 'NGN';
      if (!/^[A-Z]{3}$/.test(code)) return bad('Invalid currency code');
      const minor = parts?.amountMinor !== undefined ? (/^-?\d+$/.test(amount) ? amount : null) : majorToMinor(amount, exp);
      return minor === null ? bad('Not a valid amount') : ok({ amountMinor: minor, currencyCode: code });
    }
    case 'EMAILS': {
      const list = parts ? [str(parts.primaryEmail), ...splitList(str(parts.additionalEmails))].filter(Boolean) : splitList(raw);
      if (!list.length) return ok(null);
      const badOne = list.find((e) => !EMAIL_RE.test(e));
      if (badOne) return bad(`"${badOne}" is not a valid email`);
      return ok({ primaryEmail: list[0]!.toLowerCase(), additionalEmails: list.slice(1).map((e) => e.toLowerCase()) });
    }
    case 'PHONES': {
      const list = parts ? [str(parts.primaryPhoneNumber), ...splitList(str(parts.additionalPhones))].filter(Boolean) : splitList(raw);
      if (!list.length) return ok(null);
      const norm = list.map((p) => p.replace(/[\s().-]/g, ''));
      const badOne = norm.find((p) => !/^\+?\d{7,15}$/.test(p));
      if (badOne) return bad(`"${badOne}" is not a valid phone number`);
      return ok({
        primaryPhoneNumber: norm[0],
        primaryPhoneCountryCode: parts?.primaryPhoneCountryCode ?? null,
        primaryPhoneCallingCode: parts?.primaryPhoneCallingCode ?? null,
        additionalPhones: norm.slice(1).map((number) => ({ number })),
      });
    }
    case 'LINKS': {
      const list = parts ? [str(parts.primaryLinkUrl), ...splitList(str(parts.secondaryLinks))].filter(Boolean) : splitList(raw);
      if (!list.length) return ok(null);
      return ok({ primaryLinkUrl: list[0], primaryLinkLabel: parts?.primaryLinkLabel ?? null, secondaryLinks: list.slice(1).map((url) => ({ url, label: null })) });
    }
    case 'FULL_NAME': {
      if (parts) return ok({ firstName: str(parts.firstName), lastName: str(parts.lastName) });
      const i = raw.lastIndexOf(' ');
      return ok(i < 0 ? { firstName: raw, lastName: '' } : { firstName: raw.slice(0, i).trim(), lastName: raw.slice(i + 1).trim() });
    }
    case 'ADDRESS': {
      if (!parts) return ok({ street1: raw });
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(parts)) {
        if (str(v) === '') continue;
        out[k] = k === 'lat' || k === 'lng' ? parseNumber(str(v)) : str(v);
      }
      return Object.keys(out).length ? ok(out) : ok(null);
    }
    case 'RELATION': {
      if (UUID_RE.test(raw)) return ok(raw.toLowerCase());
      const id = opts.resolveRelation?.(field, raw);
      return id ? ok(id) : bad(`Could not find a matching ${field.label}`);
    }
    default: return bad(`Field type ${field.type} cannot be imported`);
  }
}

/** Human-readable single-cell text for exports. Inverse of `coerceField` for the importable types. */
export function valueToCell(field: FieldMeta, v: unknown, opts: { currencyExponent?: number; options?: boolean } = {}): string | number | boolean {
  if (v === null || v === undefined) return '';
  switch (field.type) {
    case 'SELECT': return opts.options === false ? String(v) : ((field.options ?? []).find((o) => o.value === v)?.label ?? String(v));
    case 'MULTI_SELECT':
      return (v as string[]).map((x) => (field.options ?? []).find((o) => o.value === x)?.label ?? x).join('; ');
    case 'ARRAY': return (v as unknown[]).join('; ');
    case 'CURRENCY': {
      const c = v as { amountMinor?: string; currencyCode?: string };
      return c.amountMinor === undefined ? '' : `${minorToMajor(String(c.amountMinor), opts.currencyExponent ?? 2)} ${c.currencyCode ?? ''}`.trim();
    }
    case 'EMAILS': {
      const e = v as { primaryEmail?: string; additionalEmails?: string[] };
      return [e.primaryEmail, ...(e.additionalEmails ?? [])].filter(Boolean).join('; ');
    }
    case 'PHONES': {
      const p = v as { primaryPhoneNumber?: string; additionalPhones?: { number: string }[] };
      return [p.primaryPhoneNumber, ...(p.additionalPhones ?? []).map((x) => x.number)].filter(Boolean).join('; ');
    }
    case 'LINKS': {
      const l = v as { primaryLinkUrl?: string; secondaryLinks?: { url: string }[] };
      return [l.primaryLinkUrl, ...(l.secondaryLinks ?? []).map((x) => x.url)].filter(Boolean).join('; ');
    }
    case 'FULL_NAME': {
      const n = v as { firstName?: string; lastName?: string };
      return [n.firstName, n.lastName].filter(Boolean).join(' ');
    }
    case 'ADDRESS': {
      const a = v as Record<string, unknown>;
      return ['street1', 'street2', 'landmark', 'city', 'lga', 'state', 'postcode', 'country'].map((k) => a[k]).filter(Boolean).join(', ');
    }
    case 'ACTOR': return (v as { name?: string }).name ?? '';
    case 'RICH_TEXT': return (v as { markdown?: string }).markdown ?? '';
    case 'DATE_TIME': return v instanceof Date ? v.toISOString() : String(v);
    case 'NUMBER': case 'NUMERIC': case 'RATING': return typeof v === 'number' ? v : String(v);
    case 'BOOLEAN': return Boolean(v);
    default: return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
}
