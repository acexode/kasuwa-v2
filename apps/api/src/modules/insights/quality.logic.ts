import { isEmptyValue } from '../dashboards/aggregate';
import type { FieldMeta } from '../common/records-gateway';

export type FieldIssue = { field: string; label: string; problem: 'missing' | 'invalid'; detail?: string };
export type RecordQuality = { completeness: number; validity: number; score: number; missing: FieldIssue[]; invalid: FieldIssue[] };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SKIP_TYPES = new Set(['UUID', 'POSITION', 'ACTOR', 'RAW_JSON', 'RELATION', 'MORPH_RELATION', 'FORMULA', 'FILES']);

/** Fields that count toward quality: user-facing and readable. Required fields weigh double. */
export function qualityFields(fields: FieldMeta[]): { field: FieldMeta; weight: number }[] {
  return fields
    .filter((f) => !f.isSystem && f.readable !== false && !SKIP_TYPES.has(f.type))
    .map((field) => ({ field, weight: field.isNullable === false ? 2 : 1 }));
}

/** Returns an error text for a present value that is malformed for its field type, else null. */
export function validate(field: FieldMeta, v: unknown): string | null {
  if (isEmptyValue(v)) return null;
  const o = (v ?? {}) as Record<string, unknown>;
  switch (field.type) {
    case 'EMAILS': {
      const all = [o.primaryEmail, ...(Array.isArray(o.additionalEmails) ? o.additionalEmails : [])].filter((e) => !isEmptyValue(e));
      return all.every((e) => EMAIL.test(String(e))) ? null : 'Not a valid email address';
    }
    case 'PHONES': {
      const digits = String(o.primaryPhoneNumber ?? '').replace(/\D/g, '');
      return !digits || (digits.length >= 7 && digits.length <= 15) ? null : 'Phone number has an unusual length';
    }
    case 'LINKS': {
      const u = String(o.primaryLinkUrl ?? '');
      if (!u) return null;
      try { new URL(/^[a-z]+:\/\//i.test(u) ? u : `https://${u}`); return null; } catch { return 'Not a valid web address'; }
    }
    case 'NUMBER': case 'NUMERIC': return Number.isFinite(Number(v)) ? null : 'Not a number';
    case 'DATE': case 'DATE_TIME': return Number.isNaN(new Date(String(v)).getTime()) ? 'Not a valid date' : null;
    case 'TEXT': return typeof v === 'string' && v.trim() !== v ? 'Has leading or trailing spaces' : null;
    default: return null;
  }
}

/** Completeness = weighted share of filled fields; validity = share of filled fields that pass; score blends them 70/30. */
export function recordQuality(fields: FieldMeta[], rec: Record<string, unknown>): RecordQuality {
  const qf = qualityFields(fields);
  let total = 0;
  let filled = 0;
  let filledCount = 0;
  let validCount = 0;
  const missing: FieldIssue[] = [];
  const invalid: FieldIssue[] = [];
  for (const { field, weight } of qf) {
    total += weight;
    const v = rec[field.apiName];
    if (isEmptyValue(v) || (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every(isEmptyValue))) {
      missing.push({ field: field.apiName, label: field.label, problem: 'missing' });
      continue;
    }
    filled += weight;
    filledCount++;
    const err = validate(field, v);
    if (err) invalid.push({ field: field.apiName, label: field.label, problem: 'invalid', detail: err });
    else validCount++;
  }
  const completeness = total ? Math.round((filled / total) * 100) : 100;
  const validity = filledCount ? Math.round((validCount / filledCount) * 100) : 100;
  return { completeness, validity, score: Math.round(completeness * 0.7 + validity * 0.3), missing, invalid };
}

export type ObjectQuality = {
  records: number; completeness: number; validity: number; score: number;
  /** Fields most often missing, worst first. */
  weakestFields: { field: string; label: string; missingPct: number }[];
  distribution: { good: number; fair: number; poor: number };
};

export function objectQuality(fields: FieldMeta[], recs: Record<string, unknown>[]): ObjectQuality {
  const qs = recs.map((r) => recordQuality(fields, r));
  const n = qs.length || 1;
  const avg = (k: 'completeness' | 'validity' | 'score') => Math.round(qs.reduce((a, q) => a + q[k], 0) / n);
  const miss = new Map<string, { label: string; count: number }>();
  for (const q of qs) for (const m of q.missing) miss.set(m.field, { label: m.label, count: (miss.get(m.field)?.count ?? 0) + 1 });
  return {
    records: qs.length,
    completeness: qs.length ? avg('completeness') : 100, validity: qs.length ? avg('validity') : 100, score: qs.length ? avg('score') : 100,
    weakestFields: [...miss.entries()].map(([field, v]) => ({ field, label: v.label, missingPct: Math.round((v.count / n) * 100) })).sort((a, b) => b.missingPct - a.missingPct).slice(0, 8),
    distribution: { good: qs.filter((q) => q.score >= 80).length, fair: qs.filter((q) => q.score >= 50 && q.score < 80).length, poor: qs.filter((q) => q.score < 50).length },
  };
}
