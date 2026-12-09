import type { Filter } from '@kasuwa/shared';

/** The ticket fields a routing or escalation rule can look at, with the values the API accepts. */
export const RULE_FIELDS = {
  priority: { options: ['low', 'normal', 'high', 'urgent'] },
  channel: { options: ['whatsapp', 'sms', 'email', 'web', 'ussd', 'voice'] },
  ticketType: { options: ['question', 'incident', 'problem', 'task'] },
  subject: { options: null },
} as const;
export type RuleField = keyof typeof RULE_FIELDS;
export const RULE_FIELD_NAMES = Object.keys(RULE_FIELDS) as RuleField[];

/** One line of the rule editor: a field and the values it may have (several values mean "is one of"). */
export type Condition = { field: RuleField; values: string[] };

/** Editor lines to the filter the API stores. `subject` is a "contains" test, the rest are "is" / "is one of". */
export function conditionsToCriteria(conds: Condition[]): Filter {
  const out: Record<string, Record<string, unknown>> = {};
  for (const c of conds) {
    const values = c.values.map((v) => v.trim()).filter(Boolean);
    if (!values.length) continue;
    out[c.field] = c.field === 'subject' ? { contains: values[0] } : values.length === 1 ? { eq: values[0] } : { in: values };
  }
  return out as Filter;
}

/** The reverse. Returns null for a filter the editor cannot show (and/or/not, other operators), so it is never rewritten by accident. */
export function criteriaToConditions(criteria: Filter | null | undefined): Condition[] | null {
  if (!criteria) return [];
  const conds: Condition[] = [];
  for (const [field, test] of Object.entries(criteria as Record<string, unknown>)) {
    if (!(field in RULE_FIELDS) || typeof test !== 'object' || test === null) return null;
    const ops = Object.keys(test);
    if (ops.length !== 1) return null;
    const v = (test as Record<string, unknown>)[ops[0]!];
    if (ops[0] === 'eq' && typeof v === 'string') conds.push({ field: field as RuleField, values: [v] });
    else if (ops[0] === 'in' && Array.isArray(v) && v.every((x) => typeof x === 'string')) conds.push({ field: field as RuleField, values: v as string[] });
    else if (ops[0] === 'contains' && field === 'subject' && typeof v === 'string') conds.push({ field: 'subject', values: [v] });
    else return null;
  }
  return conds;
}

export type SummaryFormat = {
  /** Text for an empty filter ("every ticket"). */
  empty: string;
  /** Text for a filter the editor cannot read. */
  advanced: string;
  /** Joins two conditions ("and"). */
  join: string;
  /** "Priority is urgent" / "Subject contains refund": field, kind of test, the values already translated. */
  phrase: (field: RuleField, kind: 'is' | 'oneOf' | 'contains', values: string[]) => string;
};

/** A filter in plain words, e.g. "Priority is urgent and channel is one of WhatsApp, SMS". */
export function describeCriteria(criteria: Filter | null | undefined, f: SummaryFormat, valueLabel: (field: RuleField, v: string) => string = (_, v) => v): string {
  const conds = criteriaToConditions(criteria);
  if (conds === null) return f.advanced;
  if (!conds.length) return f.empty;
  return conds
    .map((c) => f.phrase(c.field, c.field === 'subject' ? 'contains' : c.values.length > 1 ? 'oneOf' : 'is', c.values.map((v) => valueLabel(c.field, v))))
    .join(` ${f.join} `);
}

/** Moves the item with `id` one place up or down in a list that is already in order; returns the new order of ids. */
export function reorder(ids: string[], id: string, dir: -1 | 1): string[] {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const next = [...ids];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}
