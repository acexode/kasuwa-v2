import { numericValue } from '../dashboards/aggregate';

export const FORECAST_CATEGORIES = ['PIPELINE', 'BEST_CASE', 'COMMIT', 'CLOSED'] as const;
export type ForecastCategory = (typeof FORECAST_CATEGORIES)[number];
export type StageMap = Record<string, ForecastCategory | 'OMITTED'>;
export type Amounts = Record<ForecastCategory, number>;

export const DEFAULT_STAGE_MAP: StageMap = {
  QUALIFICATION: 'PIPELINE', DISCOVERY: 'PIPELINE', PROPOSAL: 'BEST_CASE', NEGOTIATION: 'COMMIT', WON: 'CLOSED', LOST: 'OMITTED',
};

export const zero = (): Amounts => ({ PIPELINE: 0, BEST_CASE: 0, COMMIT: 0, CLOSED: 0 });
export const addAmounts = (a: Amounts, b: Amounts): Amounts => ({
  PIPELINE: a.PIPELINE + b.PIPELINE, BEST_CASE: a.BEST_CASE + b.BEST_CASE, COMMIT: a.COMMIT + b.COMMIT, CLOSED: a.CLOSED + b.CLOSED,
});

/**
 * Forecast convention (as in Collaborative Forecasts): each category includes the ones above it, so
 * commit = closed + commit stages, best case = commit + best-case stages, pipeline = everything open or closed.
 */
export function cumulative(a: Amounts): Amounts {
  const commit = a.CLOSED + a.COMMIT;
  const bestCase = commit + a.BEST_CASE;
  return { CLOSED: a.CLOSED, COMMIT: commit, BEST_CASE: bestCase, PIPELINE: bestCase + a.PIPELINE };
}

export function categoryOf(stage: unknown, map: StageMap): ForecastCategory | null {
  const c = map[String(stage)];
  return !c || c === 'OMITTED' ? null : c;
}

export type OppLike = Record<string, unknown>;

/** Sums opportunity amounts by owner and category (minor units). Opportunities without an owner land under `null`. */
export function sumByOwner(opps: OppLike[], map: StageMap, fields: { amount: string; owner: string }): Map<string | null, Amounts> {
  const out = new Map<string | null, Amounts>();
  for (const o of opps) {
    const cat = categoryOf(o.stage, map);
    if (!cat) continue;
    const owner = (o[fields.owner] as string | null | undefined) ?? null;
    const amt = numericValue(o[fields.amount]) ?? 0;
    const cur = out.get(owner) ?? zero();
    cur[cat] += amt;
    out.set(owner, cur);
  }
  return out;
}

export type RoleRow = { id: string; label: string; parentId: string | null };
export type MemberRow = { id: string; name: string; roleId: string | null };
export type RollupNode = {
  roleId: string;
  label: string;
  members: { memberId: string; name: string; own: Amounts }[];
  own: Amounts;
  total: Amounts;
  children: RollupNode[];
};

/** Role tree with each member's own amounts and cumulative totals per role (a role rolls up its descendants). */
export function rollupByRole(roles: RoleRow[], members: MemberRow[], own: Map<string | null, Amounts>): { roots: RollupNode[]; unassigned: Amounts } {
  const nodes = new Map<string, RollupNode>(roles.map((r) => [r.id, { roleId: r.id, label: r.label, members: [], own: zero(), total: zero(), children: [] }]));
  const unassigned = zero();
  const used = new Set<string | null>();
  for (const m of members) {
    const amounts = own.get(m.id);
    if (amounts) used.add(m.id);
    const node = m.roleId ? nodes.get(m.roleId) : undefined;
    if (!node) {
      if (amounts) Object.assign(unassigned, addAmounts(unassigned, amounts));
      continue;
    }
    const a = amounts ?? zero();
    node.members.push({ memberId: m.id, name: m.name, own: a });
    node.own = addAmounts(node.own, a);
  }
  // Opportunities owned by nobody (or by a non-member) are reported separately, never silently dropped.
  for (const [owner, a] of own) if (!used.has(owner)) Object.assign(unassigned, addAmounts(unassigned, a));
  const roots: RollupNode[] = [];
  for (const r of roles) {
    const n = nodes.get(r.id)!;
    const parent = r.parentId ? nodes.get(r.parentId) : undefined;
    (parent ? parent.children : roots).push(n);
  }
  const total = (n: RollupNode, depth = 0): Amounts => {
    n.total = n.children.reduce((acc, c) => addAmounts(acc, total(c, depth + 1)), n.own);
    return n.total;
  };
  roots.forEach((r) => total(r));
  return { roots, unassigned };
}

/** All role ids at or below `roleId`. */
export function descendantRoles(roles: RoleRow[], roleId: string): Set<string> {
  const out = new Set<string>([roleId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const r of roles) if (r.parentId && out.has(r.parentId) && !out.has(r.id)) { out.add(r.id); grew = true; }
  }
  return out;
}

export type Adjustment = { subjectMemberId: string; category: ForecastCategory; amountMinor: number; createdAt: string };

/** Latest adjustment per (member, category) wins. */
export function latestAdjustments(list: Adjustment[]): Map<string, number> {
  const best = new Map<string, Adjustment>();
  for (const a of list) {
    const k = `${a.subjectMemberId}|${a.category}`;
    const cur = best.get(k);
    if (!cur || cur.createdAt < a.createdAt) best.set(k, a);
  }
  return new Map([...best].map(([k, v]) => [k, v.amountMinor]));
}

export const attainment = (closed: number, quota: number | null): number | null => (quota && quota > 0 ? Math.round((closed / quota) * 1000) / 10 : null);
