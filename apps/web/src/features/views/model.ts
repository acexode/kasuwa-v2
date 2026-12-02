import type { Filter, FilterOp, FieldType } from '@/lib/contracts';

/** What the API returns for a view (apps/api/src/modules/views). */
export type ViewType = 'TABLE' | 'KANBAN' | 'CALENDAR' | 'LIST' | 'MAP';
export type SortSpec = { field: string; dir: 'asc' | 'desc' };
export type GroupSpec = { field: string; granularity?: string; order?: 'position' | 'asc' | 'desc'; hidden?: string[] };
export type ViewFieldDto = { fieldId: string; position: number; width: number | null; isVisible: boolean; aggregateOp: string | null };
export type ViewSettings = {
  kanbanField?: string;
  kanbanAggregate?: { op: string; field?: string };
  /** Work-in-progress limit per column, keyed by the column's option value. Needs the Lab switch. */
  kanbanWipLimits?: Record<string, number>;
  calendarStartField?: string;
  calendarEndField?: string;
  calendarLayout?: 'day' | 'week' | 'month';
  hideEmptyGroups?: boolean;
  groupsAsTabs?: boolean;
  compact?: boolean;
  titleField?: string;
};
export type ViewDto = {
  id: string;
  objectId: string;
  name: string;
  type: ViewType;
  icon: string | null;
  position: number;
  visibility: 'PRIVATE' | 'SHARED';
  ownerMemberId: string | null;
  sharedWith: { roles: string[]; teams: string[]; programmes: string[] };
  filter: Filter;
  sorts: SortSpec[];
  groupBy: GroupSpec[];
  settings: ViewSettings;
  isDefault: boolean;
  fields: ViewFieldDto[];
};

// ---------------------------------------------------------------------------------------------
// Filter editor model
// ---------------------------------------------------------------------------------------------

export type RelativeDirection = 'past' | 'next' | 'this';
export type RelativeValue = { direction: RelativeDirection; unit: 'day' | 'week' | 'month' | 'quarter' | 'year'; amount?: number };

export type Condition = { kind: 'cond'; id: string; field: string; op: FilterOp; value: unknown };
export type Group = { kind: 'group'; id: string; op: 'and' | 'or'; negate?: boolean; children: Node[] };
export type Node = Condition | Group;

let seq = 0;
export const newId = () => `n${++seq}`;

const TEXTLIKE: FilterOp[] = ['contains', 'notContains', 'eq', 'neq', 'startsWith', 'isEmpty', 'isNotEmpty'];
const ORDERED: FilterOp[] = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'between', 'isEmpty', 'isNotEmpty'];
const DATES: FilterOp[] = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'between', 'relative', 'isEmpty', 'isNotEmpty'];

/** Operators offered per field type. Composite fields filter on a sub-field path (see `subfieldsOf`). */
export function operatorsFor(type: FieldType): FilterOp[] {
  switch (type) {
    case 'NUMBER': case 'NUMERIC': case 'RATING': case 'CURRENCY': case 'POSITION':
      return ORDERED;
    case 'DATE': case 'DATE_TIME':
      return DATES;
    case 'BOOLEAN':
      return ['eq'];
    case 'SELECT':
      return ['in', 'nin', 'isEmpty', 'isNotEmpty'];
    case 'MULTI_SELECT': case 'ARRAY':
      return ['contains', 'notContains', 'isEmpty', 'isNotEmpty'];
    case 'RELATION': case 'UUID': case 'MORPH_RELATION':
      return ['in', 'nin', 'isEmpty', 'isNotEmpty'];
    default:
      return TEXTLIKE;
  }
}

/** Composite types are filtered through a sub-field; the editor offers these paths. */
export function subfieldsOf(type: FieldType): { path: string; label: string; type: FieldType }[] | null {
  switch (type) {
    case 'FULL_NAME': return [{ path: 'firstName', label: 'First name', type: 'TEXT' }, { path: 'lastName', label: 'Last name', type: 'TEXT' }];
    case 'EMAILS': return [{ path: 'primaryEmail', label: 'Email', type: 'TEXT' }];
    case 'PHONES': return [{ path: 'primaryPhoneNumber', label: 'Phone', type: 'TEXT' }];
    case 'LINKS': return [{ path: 'primaryLinkUrl', label: 'URL', type: 'TEXT' }];
    case 'CURRENCY': return [{ path: 'amountMinor', label: 'Amount', type: 'NUMBER' }, { path: 'currencyCode', label: 'Currency', type: 'TEXT' }];
    case 'ADDRESS': return ['street1', 'city', 'lga', 'state', 'postcode', 'country'].map((p) => ({ path: p, label: p, type: 'TEXT' as FieldType }));
    case 'ACTOR': return [{ path: 'name', label: 'Name', type: 'TEXT' }];
    default: return null;
  }
}

export const NO_VALUE_OPS = new Set<FilterOp>(['isEmpty', 'isNotEmpty']);

export function defaultValueFor(type: FieldType, op: FilterOp): unknown {
  if (NO_VALUE_OPS.has(op)) return true;
  if (op === 'relative') return { direction: 'past', unit: 'day', amount: 7 } satisfies RelativeValue;
  if (op === 'between') return ['', ''];
  if (op === 'in' || op === 'nin') return [];
  if (type === 'BOOLEAN') return true;
  return '';
}

/** A condition counts as "filled in" when it would constrain the query. */
export function isComplete(c: Condition): boolean {
  if (NO_VALUE_OPS.has(c.op)) return true;
  const v = c.value;
  if (c.op === 'between') return Array.isArray(v) && v.length === 2 && v.every((x) => x !== '' && x !== null && x !== undefined);
  if (c.op === 'in' || c.op === 'nin') return Array.isArray(v) && v.length > 0;
  if (c.op === 'relative') return !!v && typeof v === 'object';
  return v !== '' && v !== null && v !== undefined;
}

export function conditionToFilter(c: Condition): Filter {
  // The API expresses isEmpty/isNotEmpty as booleans on the operator.
  return { [c.field]: { [c.op]: NO_VALUE_OPS.has(c.op) ? true : c.value } } as Filter;
}

/** Editor tree → Filter DSL. Incomplete rows are dropped; empty groups vanish. Returns `{}` for "no filter". */
export function toFilter(node: Node): Filter {
  if (node.kind === 'cond') return isComplete(node) ? conditionToFilter(node) : {};
  const parts = node.children.map(toFilter).filter((f) => Object.keys(f).length > 0);
  if (!parts.length) return {};
  const body: Filter = parts.length === 1 ? parts[0]! : ({ [node.op]: parts } as Filter);
  return node.negate ? ({ not: body } as Filter) : body;
}

const isOpMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Filter DSL → editor tree. Anything the editor cannot represent (several operators on one field) is split into AND-ed rows. */
export function fromFilter(f: Filter | undefined | null): Group {
  const root: Group = { kind: 'group', id: newId(), op: 'and', children: [] };
  if (!f) return root;
  const walk = (filter: Filter, into: Group): void => {
    for (const [key, value] of Object.entries(filter)) {
      if (value === undefined) continue;
      if (key === 'and' || key === 'or') {
        const list = value as Filter[];
        if (key === into.op) list.forEach((x) => walk(x, into));
        else {
          const g: Group = { kind: 'group', id: newId(), op: key, children: [] };
          list.forEach((x) => walk(x, g));
          into.children.push(g);
        }
      } else if (key === 'not') {
        const g: Group = { kind: 'group', id: newId(), op: 'and', negate: true, children: [] };
        walk(value as Filter, g);
        into.children.push(g);
      } else if (isOpMap(value)) {
        for (const [op, v] of Object.entries(value)) into.children.push({ kind: 'cond', id: newId(), field: key, op: op as FilterOp, value: v });
      }
    }
  };
  walk(f, root);
  return root;
}

export function countConditions(node: Node): number {
  return node.kind === 'cond' ? (isComplete(node) ? 1 : 0) : node.children.reduce((n, c) => n + countConditions(c), 0);
}

export const isEmptyFilter = (f: Filter | undefined | null): boolean => !f || Object.keys(f).length === 0;

// ---- URL sync: the filter lives in `?filter=` as base64url JSON so views are shareable ----

const b64 = {
  enc: (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))),
};

export function encodeFilter(f: Filter): string | null {
  return isEmptyFilter(f) ? null : b64.enc(JSON.stringify(f));
}

export function decodeFilter(s: string | null | undefined): Filter | null {
  if (!s) return null;
  try {
    const v = JSON.parse(b64.dec(s));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Filter) : null;
  } catch {
    return null;
  }
}

/** AND-combines the view's saved filter, the ad-hoc (URL) filter and the search box. */
export function combineFilters(...parts: (Filter | null | undefined)[]): Filter | undefined {
  const real = parts.filter((p): p is Filter => !isEmptyFilter(p));
  if (!real.length) return undefined;
  return real.length === 1 ? real[0] : ({ and: real } as Filter);
}

/** Search-in-view: matches any of the given text field paths. */
export function searchFilter(q: string, paths: string[]): Filter | null {
  const t = q.trim();
  if (!t || !paths.length) return null;
  return { or: paths.map((p) => ({ [p]: { contains: t } })) } as Filter;
}
