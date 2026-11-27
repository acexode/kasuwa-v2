import { z } from 'zod';

/**
 * Document template model. A template body is a list of blocks; text carries merge fields `{{path}}` or
 * `{{path|format}}`. A `table` block repeats one row per item of `each` (a path to an array in the merge data,
 * e.g. `lines` for quote lines). Inside a table cell, paths are resolved against the row first, then the root.
 */
const text = z.string().max(20_000);
export const BlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('heading'), level: z.number().int().min(1).max(3).default(1), text }),
  z.object({ type: z.literal('paragraph'), text, align: z.enum(['left', 'center', 'right']).default('left'), bold: z.boolean().default(false) }),
  z.object({
    type: z.literal('table'),
    each: z.string().max(200),
    columns: z.array(z.object({ header: z.string().max(200), value: z.string().max(500), align: z.enum(['left', 'right']).default('left'), width: z.number().positive().optional() })).min(1).max(12),
    /** Optional footer rows, e.g. totals; merge fields resolve against the root. */
    footer: z.array(z.object({ label: z.string().max(200), value: z.string().max(500) })).max(10).default([]),
  }),
  z.object({ type: z.literal('pagebreak') }),
  /** A signature anchor: the e-signature builder can place a field at this spot (role = signer role). */
  z.object({ type: z.literal('signature'), role: z.string().max(60).default('signer'), label: z.string().max(200).default('Signature') }),
]);
export type Block = z.infer<typeof BlockSchema>;
export const TemplateBodySchema = z.object({ blocks: z.array(BlockSchema).max(500) });
export type TemplateBody = z.infer<typeof TemplateBodySchema>;

export type RenderedBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string; align: 'left' | 'center' | 'right'; bold: boolean }
  | { type: 'table'; columns: { header: string; align: 'left' | 'right'; width?: number }[]; rows: string[][]; footer: { label: string; value: string }[] }
  | { type: 'pagebreak' }
  | { type: 'signature'; role: string; label: string };
export type RenderedDocument = { blocks: RenderedBlock[]; missing: string[] };

const FIELD = /\{\{\s*([A-Za-z0-9_.[\]]+)\s*(?:\|\s*([a-zA-Z]+)(?::([^}]*))?)?\s*\}\}/g;

export const lookup = (scope: unknown, path: string): unknown => {
  let cur: unknown = scope;
  for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
};

const isMoney = (v: unknown): v is { amountMinor: string | number; currencyCode: string } =>
  !!v && typeof v === 'object' && 'amountMinor' in v && 'currencyCode' in v;

const group = (digits: string): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** Minor units to "NGN 1,234.50" without floating point. */
export function formatMoney(v: { amountMinor: string | number; currencyCode: string }): string {
  const raw = BigInt(String(v.amountMinor));
  const neg = raw < 0n;
  const abs = (neg ? -raw : raw).toString().padStart(3, '0');
  return `${v.currencyCode} ${neg ? '-' : ''}${group(abs.slice(0, -2))}.${abs.slice(-2)}`;
}

function formatValue(value: unknown, format: string | undefined, arg: string | undefined): string {
  if (value === null || value === undefined) return '';
  switch (format?.toLowerCase()) {
    case 'upper': return String(value).toUpperCase();
    case 'lower': return String(value).toLowerCase();
    case 'date': {
      const d = new Date(String(value));
      return Number.isNaN(d.getTime()) ? String(value) : d.toISOString().slice(0, 10);
    }
    case 'number': {
      const n = Number(value);
      if (Number.isNaN(n)) return String(value);
      const [i, f] = Math.abs(n).toFixed(arg ? Number(arg) : 0).split('.');
      return `${n < 0 ? '-' : ''}${group(i!)}${f ? `.${f}` : ''}`;
    }
    default:
      break;
  }
  if (isMoney(value)) return formatMoney(value);
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    // composite fields: names and addresses read naturally in a document
    if ('firstName' in o || 'lastName' in o) return [o.firstName, o.lastName].filter(Boolean).join(' ');
    if ('street1' in o || 'city' in o) return [o.street1, o.city, o.state, o.country].filter(Boolean).join(', ');
    if ('primaryEmail' in o) return String(o.primaryEmail ?? '');
    if ('primaryPhoneNumber' in o) return String(o.primaryPhoneNumber ?? '');
    if ('primaryLinkUrl' in o) return String(o.primaryLinkUrl ?? '');
    return JSON.stringify(value);
  }
  return String(value);
}

export function mergeText(source: string, scopes: unknown[], missing: Set<string>): string {
  return source.replace(FIELD, (_m, path: string, format?: string, arg?: string) => {
    for (const s of scopes) {
      const v = lookup(s, path);
      if (v !== undefined) return formatValue(v, format, arg);
    }
    missing.add(path);
    return '';
  });
}

/** Merge fields used by a template (for the editor's field list and for validation). */
export function templateFields(body: TemplateBody): string[] {
  const out = new Set<string>();
  const scan = (s: string) => { for (const m of s.matchAll(FIELD)) out.add(m[1]!); };
  for (const b of body.blocks) {
    if (b.type === 'heading' || b.type === 'paragraph') scan(b.text);
    if (b.type === 'table') { out.add(b.each); b.columns.forEach((c) => scan(c.value)); b.footer.forEach((f) => scan(f.value)); }
  }
  return [...out].sort();
}

export function renderTemplate(body: TemplateBody, data: Record<string, unknown>): RenderedDocument {
  const missing = new Set<string>();
  const today = new Date().toISOString().slice(0, 10);
  const root = { today, ...data };
  const blocks: RenderedBlock[] = body.blocks.map((b): RenderedBlock => {
    switch (b.type) {
      case 'heading': return { type: 'heading', level: b.level, text: mergeText(b.text, [root], missing) };
      case 'paragraph': return { type: 'paragraph', align: b.align, bold: b.bold, text: mergeText(b.text, [root], missing) };
      case 'table': {
        const items = lookup(root, b.each);
        const list = Array.isArray(items) ? items : [];
        if (!Array.isArray(items)) missing.add(b.each);
        return {
          type: 'table',
          columns: b.columns.map((c) => ({ header: c.header, align: c.align, width: c.width })),
          rows: list.map((item, i) => b.columns.map((c) => mergeText(c.value, [{ row: { ...(item as object), index: i + 1 }, index: i + 1 }, item, root], missing))),
          footer: b.footer.map((f) => ({ label: f.label, value: mergeText(f.value, [root], missing) })),
        };
      }
      case 'pagebreak': return { type: 'pagebreak' };
      case 'signature': return { type: 'signature', role: b.role, label: b.label };
    }
  });
  return { blocks, missing: [...missing].sort() };
}
