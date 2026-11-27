/** UI model for a row-level rule and its conversion to/from the API predicate (`and` / `or` / `not` / leaf). */

export const RULE_OPS = ['eq', 'neq', 'in', 'nin', 'gt', 'gte', 'lt', 'lte', 'contains', 'startsWith', 'isNull', 'isNotNull'] as const;
export const RULE_REFS = ['currentMember.id', 'currentMember.userId', 'currentMember.teamIds', 'currentMember.programmeIds'] as const;
/** Server limit on nesting (each and/or/not level counts). */
export const MAX_RULE_DEPTH = 8;

export type RuleLeaf = { kind: 'leaf'; id: string; field: string; op: string; source: 'value' | 'ref'; value: string };
export type RuleGroup = { kind: 'group'; id: string; join: 'and' | 'or'; negate: boolean; children: RuleItem[] };
export type RuleItem = RuleLeaf | RuleGroup;

export type Predicate =
  | { and: Predicate[] } | { or: Predicate[] } | { not: Predicate } | { any: true }
  | { field: string; op: string; value?: unknown; ref?: string };

let seq = 0;
const uid = () => `r${++seq}`;

export const newLeaf = (patch: Partial<RuleLeaf> = {}): RuleLeaf => ({ kind: 'leaf', id: uid(), field: '', op: 'eq', source: 'value', value: '', ...patch });
export const newGroup = (children: RuleItem[] = [newLeaf()], patch: Partial<RuleGroup> = {}): RuleGroup => ({ kind: 'group', id: uid(), join: 'and', negate: false, children, ...patch });

const NO_VALUE = new Set(['isNull', 'isNotNull']);
const LIST_OPS = new Set(['in', 'nin']);

const coerce = (v: string): string | number => (v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : v);

function leafToPredicate(l: RuleLeaf): Predicate | null {
  if (!l.field) return null;
  if (NO_VALUE.has(l.op)) return { field: l.field, op: l.op };
  if (l.source === 'ref') return { field: l.field, op: l.op, ref: l.value };
  return { field: l.field, op: l.op, value: LIST_OPS.has(l.op) ? l.value.split(',').map((s) => s.trim()).filter(Boolean).map(coerce) : coerce(l.value) };
}

/** Incomplete rows (no field) and empty groups are dropped. Returns null when nothing is left. */
export function toPredicate(item: RuleItem): Predicate | null {
  if (item.kind === 'leaf') return leafToPredicate(item);
  const kids = item.children.map(toPredicate).filter((k): k is Predicate => k !== null);
  if (kids.length === 0) return null;
  const body: Predicate = kids.length === 1 ? kids[0]! : ({ [item.join]: kids } as Predicate);
  return item.negate ? { not: body } : body;
}

/** Levels of and/or/not nesting the server will see. */
export function predicateDepth(p: Predicate | null): number {
  if (!p) return 0;
  if ('and' in p) return 1 + Math.max(0, ...p.and.map(predicateDepth));
  if ('or' in p) return 1 + Math.max(0, ...p.or.map(predicateDepth));
  if ('not' in p) return 1 + predicateDepth(p.not);
  return 0;
}

const leafFromPredicate = (p: { field: string; op: string; value?: unknown; ref?: string }): RuleLeaf => {
  if (p.ref !== undefined) return newLeaf({ field: p.field, op: p.op, source: 'ref', value: p.ref });
  const v = Array.isArray(p.value) ? p.value.join(', ') : p.value === undefined || p.value === null ? '' : String(p.value);
  return newLeaf({ field: p.field, op: p.op, source: 'value', value: v });
};

function itemFromPredicate(p: Predicate): RuleItem {
  if ('and' in p) return newGroup(p.and.map(itemFromPredicate), { join: 'and' });
  if ('or' in p) return newGroup(p.or.map(itemFromPredicate), { join: 'or' });
  if ('not' in p) {
    const inner = itemFromPredicate(p.not);
    if (inner.kind === 'group' && !inner.negate) return { ...inner, negate: true };
    return newGroup([inner], { negate: true });
  }
  if ('any' in p) return newGroup([]);
  return leafFromPredicate(p);
}

/** Always returns a group so the editor has a root to render. */
export function fromPredicate(p: Predicate | null | undefined): RuleGroup {
  if (!p) return newGroup();
  const item = itemFromPredicate(p);
  return item.kind === 'group' ? item : newGroup([item]);
}

/** Replaces (or, when `fn` returns null, removes) the item with this id. */
export const mapItem = (root: RuleGroup, id: string, fn: (item: RuleItem) => RuleItem | null): RuleGroup => {
  const walk = (item: RuleItem): RuleItem | null => {
    if (item.id === id) return fn(item);
    if (item.kind === 'leaf') return item;
    return { ...item, children: item.children.map(walk).filter((c): c is RuleItem => c !== null) };
  };
  return walk(root) as RuleGroup;
};
