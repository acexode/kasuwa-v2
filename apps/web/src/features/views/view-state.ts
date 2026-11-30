import type { FieldMetadata, Filter } from '@/lib/contracts';
import { isEmptyFilter, type GroupSpec, type SortSpec, type ViewDto, type ViewFieldDto, type ViewSettings } from './model';

/** The editable, possibly-unsaved state of a view. */
export type ViewState = {
  filter: Filter;
  sorts: SortSpec[];
  groupBy: GroupSpec[];
  fields: ViewFieldDto[];
  settings: ViewSettings;
};

const HIDE_BY_DEFAULT = new Set(['id', 'createdBy', 'updatedBy', 'deletedAt', 'position', 'programmeId', 'updatedAt', 'createdAt']);
const TITLE_FIELDS = ['name', 'fullName', 'title', 'subject'];
const NOT_TABULAR = new Set(['RICH_TEXT', 'RAW_JSON', 'MORPH_RELATION', 'FILES', 'POSITION']);

export const gridFields = (fields: FieldMetadata[]): FieldMetadata[] =>
  fields.filter((f) => f.isActive && !NOT_TABULAR.has(f.type)).sort((a, b) => a.position - b.position);

/** Default columns when a view has no stored field config: the first nine non-internal fields (relations included: they render as title chips). */
export function defaultViewFields(fields: FieldMetadata[]): ViewFieldDto[] {
  // The record's title leads, as in the record-index designs; the rest keep their metadata order.
  const rank = (f: FieldMetadata) => { const i = TITLE_FIELDS.indexOf(f.apiName); return i < 0 ? TITLE_FIELDS.length : i; };
  const all = gridFields(fields).sort((a, b) => rank(a) - rank(b) || a.position - b.position);
  const visible = new Set(all.filter((f) => !HIDE_BY_DEFAULT.has(f.apiName)).slice(0, 9).map((f) => f.id));
  return all.map((f, i) => ({ fieldId: f.id, position: i, width: null, isVisible: visible.has(f.id), aggregateOp: null }));
}

/** Merges stored view fields with metadata: new fields appear hidden at the end, deleted fields disappear. */
export function resolveViewFields(fields: FieldMetadata[], stored: ViewFieldDto[]): ViewFieldDto[] {
  if (!stored.length) return defaultViewFields(fields);
  const known = new Map(gridFields(fields).map((f) => [f.id, f]));
  const kept = stored.filter((s) => known.has(s.fieldId)).sort((a, b) => a.position - b.position);
  const have = new Set(kept.map((k) => k.fieldId));
  const extra = [...known.values()].filter((f) => !have.has(f.id)).map((f) => ({ fieldId: f.id, position: 0, width: null, isVisible: false, aggregateOp: null }));
  return [...kept, ...extra].map((f, i) => ({ ...f, position: i }));
}

export function initialState(view: ViewDto, fields: FieldMetadata[], urlFilter: Filter | null): ViewState {
  return {
    filter: urlFilter ?? view.filter ?? {},
    sorts: view.sorts ?? [],
    groupBy: view.groupBy ?? [],
    fields: resolveViewFields(fields, view.fields ?? []),
    settings: view.settings ?? {},
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Dirty when anything differs from the saved view (an empty filter equals a missing one). */
export function isDirty(state: ViewState, view: ViewDto, fields: FieldMetadata[]): boolean {
  return (
    !(isEmptyFilter(state.filter) && isEmptyFilter(view.filter)) && !same(state.filter, view.filter ?? {})
  ) || !same(state.sorts, view.sorts ?? []) || !same(state.groupBy, view.groupBy ?? []) || !same(state.settings, view.settings ?? {}) ||
    !same(state.fields, resolveViewFields(fields, view.fields ?? []));
}

export const visibleFields = (state: ViewState, fields: FieldMetadata[]): { field: FieldMetadata; vf: ViewFieldDto }[] => {
  const byId = new Map(fields.map((f) => [f.id, f]));
  return state.fields.filter((v) => v.isVisible && byId.has(v.fieldId)).map((vf) => ({ field: byId.get(vf.fieldId)!, vf }));
};

/** Cycles a column's sort: none -> asc -> desc -> none. Shift keeps other sorts (multi-sort, max 3). */
export function cycleSort(sorts: SortSpec[], field: string, additive = false): SortSpec[] {
  const cur = sorts.find((s) => s.field === field);
  const others = additive ? sorts.filter((s) => s.field !== field) : [];
  if (!cur) return [...others, { field, dir: 'asc' as const }].slice(-3);
  if (cur.dir === 'asc') return sorts.map((s) => (s.field === field ? { ...s, dir: 'desc' as const } : s)).filter((s) => additive || s.field === field);
  return additive ? sorts.filter((s) => s.field !== field) : [];
}

export function setFieldProp(fields: ViewFieldDto[], fieldId: string, patch: Partial<ViewFieldDto>): ViewFieldDto[] {
  return fields.map((f) => (f.fieldId === fieldId ? { ...f, ...patch } : f));
}

export function moveField(fields: ViewFieldDto[], fieldId: string, delta: -1 | 1): ViewFieldDto[] {
  const i = fields.findIndex((f) => f.fieldId === fieldId);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= fields.length) return fields;
  const next = [...fields];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next.map((f, k) => ({ ...f, position: k }));
}
