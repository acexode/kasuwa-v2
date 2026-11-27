/** Builder state <-> the segment rule contract (`SegmentRules` in @kasuwa/shared). Pure, so it can be tested without a DOM. */

export const OPS = ['eq', 'neq', 'contains', 'notContains', 'startsWith', 'gt', 'lt', 'isEmpty', 'isNotEmpty'] as const;
export type Op = (typeof OPS)[number];
export const NO_VALUE_OPS: Op[] = ['isEmpty', 'isNotEmpty'];

export type Cond = { field: string; op: Op; value: string };
export type RelatedRow = { object: string; direction: 'forward' | 'reverse'; via: string; match: 'any' | 'none'; cond: Cond };
export type ActivityRow = { kind: string; withinDays: number; mode: 'has' | 'lacks'; min: number };
export type BuilderState = { conds: Cond[]; related: RelatedRow[]; activity: ActivityRow[]; channel: 'email' | 'whatsapp' | 'sms' };

export const emptyBuilder = (): BuilderState => ({ conds: [], related: [], activity: [], channel: 'email' });

/** Numbers and booleans typed into a text box become real values, so `gt 5` compares numerically. */
export function coerce(value: string): string | number | boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value.trim() !== '' && !Number.isNaN(Number(value))) return Number(value);
  return value;
}

export function condToFilter(c: Cond): Record<string, unknown> {
  return { [c.field]: { [c.op]: NO_VALUE_OPS.includes(c.op) ? true : coerce(c.value) } };
}

const valid = (c: Cond) => c.field.trim() !== '' && (NO_VALUE_OPS.includes(c.op) || c.value !== '');

export function buildRules(s: BuilderState) {
  const conds = s.conds.filter(valid).map(condToFilter);
  return {
    filter: conds.length === 0 ? {} : conds.length === 1 ? conds[0]! : { and: conds },
    related: s.related.filter((r) => r.object && r.via && valid(r.cond)).map((r) => ({ object: r.object, direction: r.direction, via: r.via, match: r.match, filter: condToFilter(r.cond) })),
    activity: s.activity.map((a) => ({ kind: a.kind, withinDays: a.withinDays, mode: a.mode, min: a.min })),
    channel: s.channel,
  };
}

/** Reads rules saved by the builder back into builder state (rules written elsewhere that do not fit are kept as raw JSON by the page). */
export function parseRules(rules: unknown): BuilderState | null {
  const r = rules as { filter?: Record<string, unknown>; related?: unknown[]; activity?: ActivityRow[]; channel?: BuilderState['channel'] } | null;
  if (!r || typeof r !== 'object') return emptyBuilder();
  const unwrap = (f: Record<string, unknown>): Cond | null => {
    const keys = Object.keys(f);
    if (keys.length !== 1 || ['and', 'or', 'not'].includes(keys[0]!)) return null;
    const ops = f[keys[0]!] as Record<string, unknown>;
    const op = Object.keys(ops)[0] as Op | undefined;
    if (!op || !OPS.includes(op)) return null;
    return { field: keys[0]!, op, value: NO_VALUE_OPS.includes(op) ? '' : String(ops[op]) };
  };
  const f = r.filter ?? {};
  const list = Array.isArray((f as { and?: unknown }).and) ? ((f as { and: Record<string, unknown>[] }).and) : Object.keys(f).length ? [f] : [];
  const conds = list.map(unwrap);
  if (conds.some((c) => c === null)) return null;
  const related: RelatedRow[] = [];
  for (const x of (r.related ?? []) as { object: string; direction: 'forward' | 'reverse'; via: string; match?: 'any' | 'none'; filter: Record<string, unknown> }[]) {
    const cond = unwrap(x.filter);
    if (!cond) return null;
    related.push({ object: x.object, direction: x.direction, via: x.via, match: x.match ?? 'any', cond });
  }
  return { conds: conds as Cond[], related, activity: (r.activity ?? []).map((a) => ({ ...a, min: a.min ?? 1 })), channel: r.channel ?? 'email' };
}
