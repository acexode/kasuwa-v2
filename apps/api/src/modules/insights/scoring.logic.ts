import { numericValue } from '../dashboards/aggregate';

export type ScoreKind = 'LEAD' | 'DEAL' | 'ACCOUNT';
export type Reason = { feature: string; label: string; weight: number; value: number; points: number; direction: 'positive' | 'negative' | 'neutral' };
export type Scored = { score: number; grade: string; reasons: Reason[] };
export type Weights = Record<string, number>;
export type GradeThresholds = { A: number; B: number; C: number };

export const DEFAULT_THRESHOLDS: GradeThresholds = { A: 80, B: 60, C: 40 };
export const MODEL_VERSION = 'baseline-1';

/** Object api name to what is being scored. Unknown objects are not scorable until a tenant configures weights. */
export const KIND_OF_OBJECT: Record<string, ScoreKind> = { lead: 'LEAD', opportunity: 'DEAL', company: 'ACCOUNT' };

type Feature = { key: string; label: string; weight: number; eval: (r: Record<string, unknown>, now: Date) => number | null };

const present = (v: unknown): boolean => {
  if (v === null || v === undefined || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.values(v as Record<string, unknown>).some(present);
  return true;
};
const first = (r: Record<string, unknown>, keys: string[]): unknown => keys.map((k) => r[k]).find(present);
const daysSince = (v: unknown, now: Date): number | null => {
  const t = typeof v === 'string' || v instanceof Date ? new Date(v).getTime() : NaN;
  return Number.isNaN(t) ? null : (now.getTime() - t) / 86_400_000;
};
/** 1 when fresh, falling linearly to 0 at `horizon` days. */
const recency = (days: number | null, horizon: number): number | null => (days === null ? null : Math.max(0, Math.min(1, 1 - days / horizon)));
const STAGE_PROB: Record<string, number> = { QUALIFICATION: 0.1, DISCOVERY: 0.25, PROPOSAL: 0.5, NEGOTIATION: 0.75, WON: 1, LOST: 0 };
const RATING: Record<string, number> = { HOT: 1, WARM: 0.6, COLD: 0.2 };
const HIGH_VALUE_SOURCES = new Set(['REFERRAL', 'PARTNER', 'EVENT', 'WEBSITE', 'WEB_FORM', 'INBOUND']);

const FEATURES: Record<ScoreKind, Feature[]> = {
  DEAL: [
    { key: 'stage', label: 'Stage progress', weight: 40, eval: (r) => STAGE_PROB[String(r.stage)] ?? 0.3 },
    { key: 'amount', label: 'Deal value is set', weight: 10, eval: (r) => ((numericValue(r.amount) ?? 0) > 0 ? 1 : 0) },
    { key: 'contact', label: 'Has a point of contact', weight: 10, eval: (r) => (present(r.pointOfContactId) ? 1 : 0) },
    { key: 'account', label: 'Linked to an account', weight: 5, eval: (r) => (present(r.companyId) ? 1 : 0) },
    {
      key: 'closeDate', label: 'Close date is realistic', weight: 15,
      eval: (r, now) => {
        const d = daysSince(r.closeDate, now);
        if (d === null) return 0.3;
        return d > 0 ? Math.max(0, 1 - d / 30) * 0.5 : 1; // overdue deals lose credit quickly
      },
    },
    { key: 'activity', label: 'Recent activity', weight: 20, eval: (r, now) => recency(daysSince(r.updatedAt, now), 45) },
  ],
  LEAD: [
    { key: 'email', label: 'Has an email address', weight: 15, eval: (r) => (present(first(r, ['emails', 'email'])) ? 1 : 0) },
    { key: 'phone', label: 'Has a phone number', weight: 15, eval: (r) => (present(first(r, ['phones', 'phone', 'mobile'])) ? 1 : 0) },
    { key: 'company', label: 'Company is known', weight: 10, eval: (r) => (present(first(r, ['companyName', 'company', 'companyId'])) ? 1 : 0) },
    { key: 'title', label: 'Job title is known', weight: 5, eval: (r) => (present(first(r, ['jobTitle', 'title'])) ? 1 : 0) },
    { key: 'source', label: 'High-intent source', weight: 15, eval: (r) => (HIGH_VALUE_SOURCES.has(String(first(r, ['source', 'leadSource']) ?? '').toUpperCase()) ? 1 : 0.3) },
    { key: 'rating', label: 'Rep rating', weight: 15, eval: (r) => RATING[String(r.rating ?? '').toUpperCase()] ?? 0.4 },
    { key: 'freshness', label: 'Recently created or touched', weight: 25, eval: (r, now) => recency(daysSince(r.updatedAt ?? r.createdAt, now), 30) },
  ],
  ACCOUNT: [
    { key: 'size', label: 'Company size is known', weight: 20, eval: (r) => ((numericValue(r.employees) ?? 0) > 0 ? Math.min(1, (numericValue(r.employees) ?? 0) / 200) : 0) },
    { key: 'revenue', label: 'Revenue is known', weight: 25, eval: (r) => ((numericValue(r.annualRecurringRevenue) ?? 0) > 0 ? 1 : 0) },
    { key: 'address', label: 'Location is known', weight: 15, eval: (r) => (present(r.address) ? 1 : 0) },
    { key: 'website', label: 'Website is known', weight: 10, eval: (r) => (present(r.domainName) ? 1 : 0) },
    { key: 'icp', label: 'Matches the ideal customer profile', weight: 30, eval: (r) => (r.idealCustomerProfile === true ? 1 : 0) },
  ],
};

export const featureCatalogue = (kind: ScoreKind) => FEATURES[kind].map((f) => ({ key: f.key, label: f.label, weight: f.weight }));

export function gradeFor(score: number, t: GradeThresholds = DEFAULT_THRESHOLDS): string {
  return score >= t.A ? 'A' : score >= t.B ? 'B' : score >= t.C ? 'C' : 'D';
}

/**
 * Transparent weighted baseline. Each feature yields 0..1 (null = not evaluable, excluded from the denominator);
 * score = 100 * sum(weight * value) / sum(weight). Every feature is returned as a reason, with the points it added
 * and whether it helped (>= 0.6) or hurt (< 0.35), so the UI and the LLM explanation share one source of truth.
 */
export function scoreRecord(kind: ScoreKind, record: Record<string, unknown>, overrides: Weights = {}, thresholds: GradeThresholds = DEFAULT_THRESHOLDS, now = new Date()): Scored {
  const reasons: Reason[] = [];
  let num = 0;
  let den = 0;
  for (const f of FEATURES[kind]) {
    const weight = Math.max(0, overrides[f.key] ?? f.weight);
    const value = f.eval(record, now);
    if (value === null || weight === 0) continue;
    num += weight * value;
    den += weight;
    reasons.push({ feature: f.key, label: f.label, weight, value: Math.round(value * 100) / 100, points: 0, direction: value >= 0.6 ? 'positive' : value < 0.35 ? 'negative' : 'neutral' });
  }
  const score = den === 0 ? 0 : Math.round((num / den) * 100);
  for (const r of reasons) r.points = Math.round(((r.weight * r.value) / (den || 1)) * 100 * 10) / 10;
  reasons.sort((a, b) => Math.abs(b.weight * (b.value - 0.5)) - Math.abs(a.weight * (a.value - 0.5)));
  return { score, grade: gradeFor(score, thresholds), reasons };
}

/** Deterministic explanation used when the LLM is unavailable or disallowed. */
export function plainExplanation(kind: ScoreKind, s: Scored): string {
  const pos = s.reasons.filter((r) => r.direction === 'positive').slice(0, 2).map((r) => r.label.toLowerCase());
  const neg = s.reasons.filter((r) => r.direction === 'negative').slice(0, 2).map((r) => r.label.toLowerCase());
  const noun = kind === 'DEAL' ? 'deal' : kind === 'LEAD' ? 'lead' : 'account';
  const parts = [`This ${noun} scores ${s.score}/100 (grade ${s.grade}).`];
  if (pos.length) parts.push(`In its favour: ${pos.join(', ')}.`);
  if (neg.length) parts.push(`Holding it back: ${neg.join(', ')}.`);
  return parts.join(' ');
}

export type Action = { id: string; title: string; reason: string; priority: 'high' | 'medium' | 'low' };

/** Next-best-action rules, evaluated on the record plus its score. Order is priority. */
export function nextBestActions(kind: ScoreKind, record: Record<string, unknown>, scored: Scored | null, now = new Date()): Action[] {
  const out: Action[] = [];
  const idle = daysSince(record.updatedAt, now);
  if (kind === 'DEAL') {
    const closed = ['WON', 'LOST'].includes(String(record.stage));
    if (closed) return [];
    const overdue = daysSince(record.closeDate, now);
    if (overdue !== null && overdue > 0) out.push({ id: 'deal.update-close-date', title: 'Update the close date', reason: `The close date passed ${Math.floor(overdue)} day(s) ago.`, priority: 'high' });
    if (!present(record.pointOfContactId)) out.push({ id: 'deal.add-contact', title: 'Add a point of contact', reason: 'Deals without a named contact rarely close.', priority: 'high' });
    if (idle !== null && idle > 14) out.push({ id: 'deal.follow-up', title: 'Follow up with the buyer', reason: `No update for ${Math.floor(idle)} days.`, priority: 'high' });
    if (!((numericValue(record.amount) ?? 0) > 0)) out.push({ id: 'deal.set-amount', title: 'Set the deal value', reason: 'Forecasts ignore deals with no amount.', priority: 'medium' });
    if (String(record.stage) === 'PROPOSAL') out.push({ id: 'deal.negotiate', title: 'Move to negotiation', reason: 'A proposal is out; confirm terms and timing.', priority: 'low' });
  } else if (kind === 'LEAD') {
    if (!present(first(record, ['phones', 'phone']))) out.push({ id: 'lead.get-phone', title: 'Find a phone number', reason: 'Phone contact converts best in this market.', priority: 'medium' });
    if (idle !== null && idle > 3 && (scored?.score ?? 0) >= 60) out.push({ id: 'lead.call-now', title: 'Call this lead now', reason: 'A strong lead is cooling off.', priority: 'high' });
    if (idle !== null && idle > 30) out.push({ id: 'lead.nurture', title: 'Move to nurture', reason: `Untouched for ${Math.floor(idle)} days.`, priority: 'low' });
  } else {
    if (!present(record.address)) out.push({ id: 'account.add-location', title: 'Add a location', reason: 'Territory assignment needs a country and state.', priority: 'medium' });
    if (idle !== null && idle > 60) out.push({ id: 'account.review', title: 'Review this account', reason: `No activity for ${Math.floor(idle)} days.`, priority: 'low' });
  }
  const rank = { high: 0, medium: 1, low: 2 } as const;
  return out.sort((a, b) => rank[a.priority] - rank[b.priority]);
}
