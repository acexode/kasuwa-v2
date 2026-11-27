import { evaluateFilter, type Filter } from '@kasuwa/shared';

export type TerritoryNode = { id: string; name: string; parentId: string | null; criteria: Filter; position: number };

const isEmptyCriteria = (f: Filter | null | undefined): boolean => !f || Object.keys(f).length === 0;

/**
 * Lead-like records carry flat `country`/`state` fields; accounts carry an `address` composite.
 * Rules are written once against the account shape, so other objects are mapped onto it.
 */
export function normaliseForRules(record: Record<string, unknown>): Record<string, unknown> {
  const address = (record.address && typeof record.address === 'object' ? record.address : {}) as Record<string, unknown>;
  const flat = (k: string) => (typeof record[k] === 'string' && record[k] !== '' ? record[k] : undefined);
  return {
    ...record,
    address: { ...address, country: address.country ?? flat('country'), state: address.state ?? flat('state'), city: address.city ?? flat('city') },
    employees: record.employees ?? record.companySize ?? record.size,
  };
}

/** Ids of `node` and every ancestor, nearest first. */
export function ancestorsOf(nodes: Map<string, TerritoryNode>, id: string): string[] {
  const out: string[] = [];
  for (let cur: string | null = id, hops = 0; cur && hops < 64; hops++) {
    out.push(cur);
    cur = nodes.get(cur)?.parentId ?? null;
  }
  return out;
}

/**
 * Territories whose own rules match the record, minus any whose descendant also matches: the account belongs to the most
 * specific territory and rolls up to its parents through the hierarchy. A territory with empty rules never matches.
 */
export function matchTerritories(nodes: TerritoryNode[], record: Record<string, unknown>, now = new Date()): TerritoryNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const bag = normaliseForRules(record);
  const matched = nodes.filter((n) => !isEmptyCriteria(n.criteria) && evaluateFilter(n.criteria, bag, now));
  const shadowed = new Set<string>();
  for (const m of matched) for (const a of ancestorsOf(byId, m.id).slice(1)) shadowed.add(a);
  return matched.filter((m) => !shadowed.has(m.id)).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
}

export type AssignmentRow = { object: string; recordId: string; territoryId: string };
const key = (a: AssignmentRow) => `${a.object}|${a.recordId}|${a.territoryId}`;

/** Diff between stored RULE assignments and the desired set. */
export function diffAssignments(existing: AssignmentRow[], desired: AssignmentRow[]): { add: AssignmentRow[]; remove: AssignmentRow[] } {
  const have = new Set(existing.map(key));
  const want = new Set(desired.map(key));
  return { add: desired.filter((d) => !have.has(key(d))), remove: existing.filter((e) => !want.has(key(e))) };
}

/** Flags a parent cycle if `parentId` were set on `id`. */
export function wouldCycle(nodes: Map<string, { parentId: string | null }>, id: string, parentId: string | null): boolean {
  for (let cur = parentId, hops = 0; cur && hops < 64; hops++) {
    if (cur === id) return true;
    cur = nodes.get(cur)?.parentId ?? null;
  }
  return false;
}
