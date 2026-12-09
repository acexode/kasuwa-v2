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

export type RoleOrg = { roles: RoleRow[]; members: MemberRow[] };
export type QuotaRow = { ownerType: string; ownerId: string | null; territoryId: string | null; amountMinor: string };
export type RoleForecastRow = {
  memberId: string; name: string; roleId: string | null;
  own: Amounts; rollup: Amounts; adjusted: Amounts; forecast: Amounts;
  quota: number | null; quotaDerived: boolean; attainmentPct: number | null;
  adjustedCategories: ForecastCategory[];
};

/**
 * One row per member: own deals, role roll-up, manager adjustments (latest per category) and quota.
 * The Forecast page and Home both read through this, so the two always agree for the same period.
 */
export function buildRoleRows(org: RoleOrg, own: Map<string | null, Amounts>, quotas: QuotaRow[], adjustments: Adjustment[]) {
  const { roots, unassigned } = rollupByRole(org.roles, org.members, own);
  const roleTotal = new Map<string, Amounts>();
  const walk = (n: RollupNode) => { roleTotal.set(n.roleId, n.total); n.children.forEach(walk); };
  roots.forEach(walk);
  const childTotals = (roleId: string) => org.roles.filter((r) => r.parentId === roleId).reduce((acc, r) => addAmounts(acc, roleTotal.get(r.id) ?? zero()), zero());
  const latest = latestAdjustments(adjustments);
  const userQuota = new Map(quotas.filter((q) => q.ownerType === 'USER' && q.ownerId).map((q) => [q.ownerId!, Number(q.amountMinor)]));
  const teamQuota = new Map(quotas.filter((q) => q.ownerType === 'TEAM' && q.ownerId).map((q) => [q.ownerId!, Number(q.amountMinor)]));
  const roleOf = new Map(org.members.map((m) => [m.id, m.roleId]));

  const rows: RoleForecastRow[] = org.members.map((m) => {
    const mine = own.get(m.id) ?? zero();
    const rollup = m.roleId ? addAmounts(mine, childTotals(m.roleId)) : mine;
    const adjusted = zero();
    const adjustedCategories: ForecastCategory[] = [];
    for (const c of FORECAST_CATEGORIES) {
      const o = latest.get(`${m.id}|${c}`);
      adjusted[c] = o ?? rollup[c];
      if (o !== undefined) adjustedCategories.push(c);
    }
    const hasTeam = !!m.roleId && org.roles.some((r) => r.parentId === m.roleId);
    let quota = userQuota.get(m.id) ?? null;
    let derived = false;
    if (teamQuota.has(m.id)) quota = teamQuota.get(m.id)!;
    else if (hasTeam) {
      const sub = org.members.filter((x) => x.roleId && x.roleId !== m.roleId && descendantRoles(org.roles, m.roleId!).has(x.roleId)).map((x) => userQuota.get(x.id) ?? 0);
      quota = (quota ?? 0) + sub.reduce((a, b) => a + b, 0) || null;
      derived = quota !== null && !userQuota.has(m.id);
    }
    return {
      memberId: m.id, name: m.name, roleId: roleOf.get(m.id) ?? null, own: mine, rollup, adjusted,
      forecast: cumulative(adjusted), quota, quotaDerived: derived, attainmentPct: attainment(adjusted.CLOSED, quota), adjustedCategories,
    };
  }).filter((r) => r.quota !== null || Object.values(r.rollup).some((v) => v !== 0) || r.adjustedCategories.length > 0);
  return { rows, roots, unassigned };
}

export type TeamTotals = { quota: number; closed: number; commit: number; bestCase: number; pipeline: number };

/**
 * The team figure. A flat team adds every person's forecast (adjustments included). With a role hierarchy each manager's row already
 * contains their reports, so adding rows would count people twice: the team is then totalled from everyone's own deals.
 */
export function teamTotals(rows: RoleForecastRow[]): TeamTotals {
  const flat = rows.every((r) => CATEGORY_KEYS.every((c) => r.own[c] === r.rollup[c]));
  const sum = (pick: (r: RoleForecastRow) => number) => rows.reduce((n, r) => n + pick(r), 0);
  return {
    quota: sum((r) => (r.quotaDerived ? 0 : (r.quota ?? 0))),
    closed: flat ? sum((r) => r.forecast.CLOSED) : sum((r) => r.own.CLOSED),
    commit: flat ? sum((r) => r.forecast.COMMIT) : sum((r) => r.own.CLOSED + r.own.COMMIT),
    bestCase: flat ? sum((r) => r.forecast.BEST_CASE) : sum((r) => r.own.CLOSED + r.own.COMMIT + r.own.BEST_CASE),
    pipeline: flat ? sum((r) => r.adjusted.PIPELINE) : sum((r) => r.own.PIPELINE),
  };
}
const CATEGORY_KEYS = FORECAST_CATEGORIES;

export type CallLogEntry = { memberId: string; callMinor: number; closedMinor: number; submittedAt: Date };
export type Accuracy = { expectedMinor: number; actualMinor: number; pct: number | null; members: number };

/**
 * Last week's call against what closed. For each member, the latest call made between 14 and 7 days ago:
 * "expected" is what they said would still close (call minus already closed), "actual" is what closed since.
 * Accuracy is the smaller over the larger, so over- and under-calling both cost; null when nobody called anything.
 */
export function callAccuracy(log: CallLogEntry[], closedNow: Map<string, number>, now: Date): Accuracy {
  const to = now.getTime() - 7 * 86_400_000;
  const from = to - 7 * 86_400_000;
  const latest = new Map<string, CallLogEntry>();
  for (const e of log) {
    const t = e.submittedAt.getTime();
    if (t < from || t >= to) continue;
    const cur = latest.get(e.memberId);
    if (!cur || cur.submittedAt < e.submittedAt) latest.set(e.memberId, e);
  }
  let expected = 0;
  let actual = 0;
  for (const e of latest.values()) {
    expected += Math.max(0, e.callMinor - e.closedMinor);
    actual += Math.max(0, (closedNow.get(e.memberId) ?? 0) - e.closedMinor);
  }
  const hi = Math.max(expected, actual);
  return { expectedMinor: expected, actualMinor: actual, pct: hi === 0 ? null : Math.round((Math.min(expected, actual) / hi) * 100), members: latest.size };
}

export type QuotaImportRow = { email: string; amountMinor: number };

/** Parses a quota CSV (columns email and amount, any order; amount in whole currency units, decimals allowed). Bad rows are reported by line. */
export function parseQuotaRows(table: string[][]): { rows: QuotaImportRow[]; errors: { line: number; message: string }[] } {
  const head = (table[0] ?? []).map((h) => h.trim().toLowerCase());
  const ei = head.indexOf('email');
  const ai = head.findIndex((h) => h === 'amount' || h === 'quota');
  if (ei < 0 || ai < 0) return { rows: [], errors: [{ line: 1, message: 'The first row must have "email" and "amount" columns' }] };
  const rows: QuotaImportRow[] = [];
  const errors: { line: number; message: string }[] = [];
  const seen = new Set<string>();
  table.slice(1).forEach((r, i) => {
    const line = i + 2;
    const email = (r[ei] ?? '').trim().toLowerCase();
    if (!email && !(r[ai] ?? '').trim()) return;
    const raw = (r[ai] ?? '').trim().replace(/[,\s]/g, '');
    const n = Number(raw);
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) errors.push({ line, message: 'Invalid email' });
    else if (!raw || !Number.isFinite(n) || n < 0) errors.push({ line, message: 'Amount must be a number of zero or more' });
    else if (seen.has(email)) errors.push({ line, message: 'Duplicate email' });
    else { seen.add(email); rows.push({ email, amountMinor: Math.round(n * 100) }); }
  });
  return { rows, errors };
}
