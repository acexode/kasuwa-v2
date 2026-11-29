/** Builder state <-> the segment rule contract (`SegmentRules` in @kasuwa/shared). Pure, so it can be tested without a DOM. */

export const OPS = ['eq', 'neq', 'contains', 'notContains', 'startsWith', 'gt', 'gte', 'lt', 'lte', 'isEmpty', 'isNotEmpty', 'in'] as const;
export type Op = (typeof OPS)[number];
export const NO_VALUE_OPS: Op[] = ['isEmpty', 'isNotEmpty'];

export const ENGAGEMENT_KINDS = ['email_opened', 'email_clicked', 'form_submitted', 'page_visited', 'event_registered'] as const;
export type RelatedKind = 'company' | 'opportunity';

/** One row of a group: a field of the contact, a field of their account or deals, or something they did. */
export type Row =
  | { kind: 'contact'; field: string; op: Op; value: string }
  | { kind: 'related'; object: RelatedKind; field: string; op: Op; value: string }
  | { kind: 'engagement'; event: (typeof ENGAGEMENT_KINDS)[number]; mode: 'has' | 'lacks'; withinDays: number };
export type Group = { rows: Row[] };
export type BuilderState = { groups: Group[]; channel: 'email' | 'whatsapp' | 'sms' };

export const emptyBuilder = (): BuilderState => ({ groups: [{ rows: [] }], channel: 'whatsapp' });

/** Where a related object attaches to a contact. */
export const RELATED_LINK: Record<RelatedKind, { direction: 'forward' | 'reverse'; via: string }> = {
  company: { direction: 'forward', via: 'companyId' },
  opportunity: { direction: 'reverse', via: 'pointOfContactId' },
};

/** Numbers and booleans typed into a text box become real values, so `gt 5` compares numerically. */
export function coerce(value: string): string | number | boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value.trim() !== '' && !Number.isNaN(Number(value))) return Number(value);
  return value;
}

const valueOf = (op: Op, value: string): unknown => {
  if (NO_VALUE_OPS.includes(op)) return true;
  if (op === 'in') return value.split(',').map((v) => v.trim()).filter(Boolean).map(coerce);
  return coerce(value);
};

export function condToFilter(c: { field: string; op: Op; value: string }): Record<string, unknown> {
  return { [c.field]: { [c.op]: valueOf(c.op, c.value) } };
}

const done = (c: { field: string; op: Op; value: string }) => c.field.trim() !== '' && (NO_VALUE_OPS.includes(c.op) || c.value.trim() !== '');

/** A row that is finished enough to count (an empty value is ignored rather than matching everyone). */
export const rowDone = (r: Row): boolean => (r.kind === 'engagement' ? r.withinDays >= 1 : done(r));

export function buildRules(s: BuilderState) {
  const groups = s.groups.map((g) => {
    const contacts = g.rows.filter((r): r is Extract<Row, { kind: 'contact' }> => r.kind === 'contact' && done(r)).map(condToFilter);
    return {
      filter: contacts.length === 0 ? {} : contacts.length === 1 ? contacts[0]! : { and: contacts },
      related: g.rows.filter((r): r is Extract<Row, { kind: 'related' }> => r.kind === 'related' && done(r)).map((r) => ({ object: r.object, ...RELATED_LINK[r.object], match: 'any' as const, filter: condToFilter(r) })),
      activity: g.rows.filter((r): r is Extract<Row, { kind: 'engagement' }> => r.kind === 'engagement' && rowDone(r)).map((r) => ({ kind: r.event, withinDays: r.withinDays, mode: r.mode, min: 1 })),
    };
  }).filter((g) => Object.keys(g.filter).length || g.related.length || g.activity.length);
  return { filter: {}, related: [], activity: [], groups, channel: s.channel };
}

type RawGroup = { filter?: Record<string, unknown>; related?: { object: string; direction: 'forward' | 'reverse'; via: string; filter: Record<string, unknown> }[]; activity?: { kind: (typeof ENGAGEMENT_KINDS)[number]; withinDays: number; mode: 'has' | 'lacks' }[] };

/** Reads rules saved by the builder (or the older single-group shape) back into builder state; null when they use something it cannot show. */
export function parseRules(rules: unknown): BuilderState | null {
  const r = rules as (RawGroup & { groups?: RawGroup[]; channel?: BuilderState['channel'] }) | null;
  if (!r || typeof r !== 'object') return emptyBuilder();
  const unwrap = (f: Record<string, unknown>): { field: string; op: Op; value: string } | null => {
    const keys = Object.keys(f);
    if (keys.length !== 1 || ['and', 'or', 'not'].includes(keys[0]!)) return null;
    const ops = f[keys[0]!] as Record<string, unknown>;
    const op = Object.keys(ops)[0] as Op | undefined;
    if (!op || !OPS.includes(op)) return null;
    const v = ops[op];
    return { field: keys[0]!, op, value: NO_VALUE_OPS.includes(op) ? '' : Array.isArray(v) ? v.join(', ') : String(v) };
  };
  const readGroup = (g: RawGroup): Group | null => {
    const f = g.filter ?? {};
    const list = Array.isArray((f as { and?: unknown }).and) ? (f as { and: Record<string, unknown>[] }).and : Object.keys(f).length ? [f] : [];
    const rows: Row[] = [];
    for (const c of list) {
      const u = unwrap(c);
      if (!u) return null;
      rows.push({ kind: 'contact', ...u });
    }
    for (const x of g.related ?? []) {
      const u = unwrap(x.filter);
      if (!u || (x.object !== 'company' && x.object !== 'opportunity')) return null;
      rows.push({ kind: 'related', object: x.object, ...u });
    }
    for (const a of g.activity ?? []) rows.push({ kind: 'engagement', event: a.kind, mode: a.mode, withinDays: a.withinDays });
    return { rows };
  };
  const raw = r.groups?.length ? r.groups : [r];
  const groups = raw.map(readGroup);
  if (groups.some((g) => g === null)) return null;
  return { groups: groups as Group[], channel: r.channel ?? 'whatsapp' };
}

export const rowCount = (s: BuilderState): number => s.groups.reduce((n, g) => n + g.rows.length, 0);
