import type { MapNode, RelationshipMap } from './api';

export type OrgNode = MapNode & { reports: OrgNode[] };

/**
 * Turns the relationship map's flat nodes and `reportsTo` edges into a forest for the org chart.
 * Cycle-safe: a node already placed is never placed twice, so bad data renders flat instead of looping.
 */
export function buildOrgTree(map: Pick<RelationshipMap, 'nodes' | 'edges'>): OrgNode[] {
  const byId = new Map(map.nodes.map((n) => [n.personId, { ...n, reports: [] as OrgNode[] }]));
  const bossOf = new Map(map.edges.map((e) => [e.from, e.to]));
  const placed = new Set<string>();
  const place = (id: string): OrgNode | null => {
    const n = byId.get(id);
    if (!n || placed.has(id)) return null;
    placed.add(id);
    for (const [from, to] of bossOf) if (to === id) { const child = place(from); if (child) n.reports.push(child); }
    n.reports.sort((a, b) => a.name.localeCompare(b.name));
    return n;
  };
  const roots: OrgNode[] = [];
  for (const n of map.nodes) if (!bossOf.has(n.personId) || !byId.has(bossOf.get(n.personId)!)) { const r = place(n.personId); if (r) roots.push(r); }
  for (const n of map.nodes) { const r = place(n.personId); if (r) roots.push(r); } // leftovers (cycles)
  return roots.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name));
}
