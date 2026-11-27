import type { Filter } from '@kasuwa/shared';
import { z } from 'zod';
import { ChartRequestSchema, type ChartRequest } from '../dashboards/dashboard.schemas';
import type { FieldMeta, ObjectMeta } from '../common/records-gateway';

export type NlSource = 'llm' | 'heuristic';
export type NlResult = { request: ChartRequest; source: NlSource; interpretation: string; notes: string[] };

/** Words that name an object, mapped to its api name. */
const OBJECT_WORDS: [RegExp, string][] = [
  [/\b(deals?|opportunit(?:y|ies)|pipeline)\b/i, 'opportunity'],
  [/\b(leads?)\b/i, 'lead'],
  [/\b(accounts?|compan(?:y|ies)|customers?|clients?)\b/i, 'company'],
  [/\b(contacts?|people|persons?)\b/i, 'person'],
  [/\b(tasks?|to-?dos?)\b/i, 'task'],
];
const WON = /\b(won|closed[- ]won)\b/i;
const LOST = /\b(lost|closed[- ]lost)\b/i;
const OPEN = /\b(open|active|in progress)\b/i;
const MONEY = /\b(revenue|amount|value|worth|total|sum)\b/i;
const AVG = /\b(average|avg|mean)\b/i;

type Rel = { direction: 'past' | 'next' | 'this'; unit: 'day' | 'week' | 'month' | 'quarter' | 'year'; amount?: number };

/** "last quarter", "this month", "last 30 days", "next 2 weeks", "this year". */
export function parseTimePhrase(q: string): { rel: Rel; phrase: string } | null {
  const units = 'day|week|month|quarter|year';
  let m = q.match(new RegExp(`\\b(last|past|previous)\\s+(\\d+)\\s+(${units})s?\\b`, 'i'));
  if (m) return { rel: { direction: 'past', unit: m[3]!.toLowerCase() as Rel['unit'], amount: Number(m[2]) }, phrase: m[0] };
  m = q.match(new RegExp(`\\bnext\\s+(\\d+)\\s+(${units})s?\\b`, 'i'));
  if (m) return { rel: { direction: 'next', unit: m[2]!.toLowerCase() as Rel['unit'], amount: Number(m[1]) }, phrase: m[0] };
  m = q.match(new RegExp(`\\b(last|previous)\\s+(${units})\\b`, 'i'));
  if (m) return { rel: { direction: 'past', unit: m[2]!.toLowerCase() as Rel['unit'], amount: 1 }, phrase: m[0] };
  m = q.match(new RegExp(`\\bnext\\s+(${units})\\b`, 'i'));
  if (m) return { rel: { direction: 'next', unit: m[1]!.toLowerCase() as Rel['unit'], amount: 1 }, phrase: m[0] };
  m = q.match(new RegExp(`\\bthis\\s+(${units})\\b`, 'i'));
  if (m) return { rel: { direction: 'this', unit: m[1]!.toLowerCase() as Rel['unit'] }, phrase: m[0] };
  return null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Finds the field a "by X" phrase refers to: label or api name match first, then composite sub-fields such as address.state. */
export function matchGroupField(obj: ObjectMeta, word: string): { field: string; granularity?: 'month' | 'quarter' | 'year' | 'week' | 'day' } | null {
  const w = norm(word);
  if (!w) return null;
  const gran = ({ month: 'month', monthly: 'month', quarter: 'quarter', quarterly: 'quarter', year: 'year', yearly: 'year', week: 'week', weekly: 'week', day: 'day', daily: 'day' } as const)[w];
  if (gran) {
    const date = obj.fields.find((f) => f.type === 'DATE' || f.type === 'DATE_TIME');
    const prefer = obj.fields.find((f) => ['closeDate', 'createdAt'].includes(f.apiName) && (f.type === 'DATE' || f.type === 'DATE_TIME')) ?? date;
    return prefer ? { field: prefer.apiName, granularity: gran } : null;
  }
  const direct = obj.fields.find((f) => norm(f.apiName) === w || norm(f.label) === w || norm(f.label) === `${w}s` || norm(f.apiName) + 's' === w);
  if (direct) return { field: direct.apiName };
  const alias: Record<string, string> = { region: 'state', location: 'state', area: 'state', rep: 'ownerId', owner: 'ownerId', salesperson: 'ownerId', stage: 'stage', status: 'status', source: 'source' };
  const target = alias[w];
  if (target) {
    const f = obj.fields.find((x) => x.apiName === target);
    if (f) return { field: f.apiName };
    const addr = obj.fields.find((x) => x.type === 'ADDRESS');
    if (addr && ['state', 'city', 'country'].includes(target)) return { field: `${addr.apiName}.${target}` };
  }
  const addr = obj.fields.find((x) => x.type === 'ADDRESS');
  if (addr && ['state', 'city', 'country', 'lga'].includes(w)) return { field: `${addr.apiName}.${w}` };
  return null;
}

function pickDateField(obj: ObjectMeta, won: boolean): FieldMeta | undefined {
  const names = won ? ['closeDate', 'createdAt'] : ['createdAt', 'closeDate'];
  return names.map((n) => obj.fields.find((f) => f.apiName === n)).find(Boolean) ?? obj.fields.find((f) => f.type === 'DATE_TIME' || f.type === 'DATE');
}

/** Rule-based question parser; deterministic fallback when the LLM answer is missing or invalid. */
export function heuristicParse(question: string, objects: ObjectMeta[]): NlResult | null {
  const hit = OBJECT_WORDS.find(([re, api]) => re.test(question) && objects.some((o) => o.apiName === api));
  if (!hit) return null;
  const obj = objects.find((o) => o.apiName === hit[1])!;
  const notes: string[] = [];
  const parts: Filter[] = [];
  const bits: string[] = [obj.labelPlural];

  const stageField = obj.fields.find((f) => f.apiName === 'stage' && f.type === 'SELECT');
  const won = WON.test(question);
  if (stageField && (won || LOST.test(question) || OPEN.test(question))) {
    const values = (stageField.options ?? []).map((o) => o.value);
    const pick = (re: RegExp) => values.filter((v) => re.test(v));
    const stages = won ? pick(/^won$|closed.?won/i) : LOST.test(question) ? pick(/lost/i) : values.filter((v) => !/won|lost/i.test(v));
    if (stages.length) {
      parts.push({ [stageField.apiName]: { in: stages } } as Filter);
      bits.push(won ? 'that were won' : LOST.test(question) ? 'that were lost' : 'that are open');
    }
  }
  const time = parseTimePhrase(question);
  if (time) {
    const df = pickDateField(obj, won);
    if (df) {
      parts.push({ [df.apiName]: { relative: time.rel } } as Filter);
      bits.push(`${time.phrase.toLowerCase()} (by ${df.label.toLowerCase()})`);
    } else notes.push('No date field found to apply the time range to.');
  }

  let groupBy: ChartRequest['groupBy'];
  const by = question.match(/\bby\s+([a-z][a-z .-]*?)(?=$|\?|,|\bin\b|\bfor\b|\bthis\b|\blast\b)/i);
  if (by) {
    const g = matchGroupField(obj, by[1]!.trim().split(/\s+/)[0]!) ?? matchGroupField(obj, by[1]!.trim());
    if (g) {
      groupBy = g.granularity ? { field: g.field, granularity: g.granularity } : { field: g.field };
      bits.push(`grouped by ${by[1]!.trim()}`);
    } else notes.push(`Could not find a field for "${by[1]!.trim()}"; showing a single total.`);
  }

  let aggregate: ChartRequest['aggregate'] = { op: 'count' };
  const amountField = obj.fields.find((f) => f.type === 'CURRENCY');
  if (amountField && MONEY.test(question) && !/\bhow many|number of|count\b/i.test(question)) aggregate = { op: AVG.test(question) ? 'avg' : 'sum', field: `${amountField.apiName}.amountMinor` };
  else if (amountField && AVG.test(question)) aggregate = { op: 'avg', field: `${amountField.apiName}.amountMinor` };

  const filter = parts.length === 0 ? undefined : parts.length === 1 ? parts[0] : ({ and: parts } as Filter);
  const parsed = ChartRequestSchema.safeParse({ object: obj.apiName, aggregate, groupBy, filter });
  if (!parsed.success) return null;
  return { request: parsed.data, source: 'heuristic', interpretation: `${aggregate.op === 'count' ? 'Count of' : aggregate.op === 'avg' ? 'Average of' : 'Total of'} ${bits.join(' ')}`, notes };
}

/** What the model is asked to return. Validated against the live metadata before use. */
export const LlmAnswerSchema = z.object({ object: z.string(), aggregate: z.object({ op: z.string(), field: z.string().optional() }).optional(), groupBy: z.object({ field: z.string(), granularity: z.string().optional() }).optional(), filter: z.record(z.string(), z.unknown()).optional(), interpretation: z.string().optional() });

export const LLM_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    object: { type: 'string' },
    aggregate: { type: 'object', properties: { op: { type: 'string' }, field: { type: 'string' } } },
    groupBy: { type: 'object', properties: { field: { type: 'string' }, granularity: { type: 'string' } } },
    filter: { type: 'object' },
    interpretation: { type: 'string' },
  },
  required: ['object'],
};

/** Validates an LLM answer: known object, readable fields only, valid filter and aggregate. Returns null when unusable. */
export function acceptLlmAnswer(raw: string, objects: ObjectMeta[]): NlResult | null {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return null; }
  const a = LlmAnswerSchema.safeParse(json);
  if (!a.success) return null;
  const obj = objects.find((o) => o.apiName === a.data.object);
  if (!obj) return null;
  const known = (path: string) => obj.fields.some((f) => f.apiName === path.split('.')[0]);
  if (a.data.groupBy && !known(a.data.groupBy.field)) return null;
  if (a.data.aggregate?.field && !known(a.data.aggregate.field)) return null;
  const filterKeys = (f: Record<string, unknown>): string[] => Object.entries(f).flatMap(([k, v]) => (['and', 'or'].includes(k) && Array.isArray(v) ? v.flatMap((x) => filterKeys(x as Record<string, unknown>)) : k === 'not' && v && typeof v === 'object' ? filterKeys(v as Record<string, unknown>) : [k]));
  if (a.data.filter && filterKeys(a.data.filter).some((k) => !known(k) && k !== 'id')) return null;
  const parsed = ChartRequestSchema.safeParse({ object: a.data.object, aggregate: a.data.aggregate ?? { op: 'count' }, groupBy: a.data.groupBy, filter: a.data.filter });
  if (!parsed.success) return null;
  return { request: parsed.data, source: 'llm', interpretation: a.data.interpretation ?? `${parsed.data.aggregate.op} of ${a.data.object}`, notes: [] };
}

/** One line per object and readable field, for the prompt. Only metadata the caller may see is ever sent. */
export function catalogueText(objects: ObjectMeta[]): string {
  return objects.map((o) => `${o.apiName}: ${o.fields.map((f) => `${f.apiName}(${f.type}${f.options?.length ? `:${f.options.map((x) => x.value).join('|')}` : ''})`).join(', ')}`).join('\n');
}
