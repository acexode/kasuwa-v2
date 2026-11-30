import type { NavItem, NavNode } from './navigation.types';

/** Nests items by parentId and sorts siblings by position. Orphans (missing parent) float to the top level. */
export function buildNavTree(items: NavItem[]): NavNode[] {
  const nodes = new Map<string, NavNode>(items.map((i) => [i.id, { ...i, children: [] }]));
  const roots: NavNode[] = [];
  for (const n of nodes.values()) {
    const parent = n.parentId ? nodes.get(n.parentId) : undefined;
    (parent ? parent.children : roots).push(n);
  }
  const sort = (list: NavNode[]): NavNode[] => {
    list.sort((a, b) => a.position - b.position || a.label.localeCompare(b.label));
    for (const n of list) sort(n.children);
    return list;
  };
  return sort(roots);
}

/** True if moving `id` under `newParentId` would create a cycle. */
export function wouldCycle(items: Pick<NavItem, 'id' | 'parentId'>[], id: string, newParentId: string | null): boolean {
  const parentOf = new Map(items.map((i) => [i.id, i.parentId]));
  for (let cur = newParentId, hops = 0; cur && hops < 1000; cur = parentOf.get(cur) ?? null, hops++) {
    if (cur === id) return true;
  }
  return false;
}
