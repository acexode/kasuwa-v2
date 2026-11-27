import { evaluateFilter, type Filter } from '@kasuwa/shared';
import type { Layout, LayoutWidget } from './layout.types';

export type ResolveInput = {
  roleIds: string[];
  programmeIds: string[] | '*';
  recordTypeId?: string | null;
};

type Candidate = Pick<Layout, 'roleIds' | 'programmeIds' | 'recordTypeId' | 'isDefault'>;

/**
 * A candidate applies only if every restriction it declares matches the viewer.
 * Returns a specificity score (higher wins), or -1 when it does not apply.
 * Record type outranks role, which outranks programme; the default layout scores 0.
 */
export function layoutScore(c: Candidate, input: ResolveInput): number {
  let score = 0;
  if (c.recordTypeId) {
    if (c.recordTypeId !== input.recordTypeId) return -1;
    score += 4;
  }
  if (c.roleIds.length) {
    if (!c.roleIds.some((r) => input.roleIds.includes(r))) return -1;
    score += 2;
  }
  if (c.programmeIds.length) {
    const visible = input.programmeIds === '*' ? c.programmeIds : c.programmeIds.filter((p) => input.programmeIds.includes(p));
    if (!visible.length) return -1;
    score += 1;
  }
  return score;
}

/** Most specific applicable layout; on a tie a non-default beats the default, then the earlier candidate wins. */
export function resolveLayout<T extends Candidate>(candidates: T[], input: ResolveInput): T | null {
  let best: T | null = null;
  let bestScore = -1;
  for (const c of candidates) {
    const s = layoutScore(c, input);
    // On equal specificity a tenant-edited layout beats the seeded default.
    if (s > bestScore || (s === bestScore && best?.isDefault && !c.isDefault)) {
      best = c;
      bestScore = s;
    }
  }
  return best;
}

/** Drops widgets whose conditional display does not match the record. */
export function applyConditionalDisplay(layout: Layout, record: unknown): Layout {
  const visible = (w: LayoutWidget): boolean =>
    !w.conditionalDisplay || evaluateFilter(w.conditionalDisplay as Filter, record);
  return { ...layout, tabs: layout.tabs.map((t) => ({ ...t, widgets: t.widgets.filter(visible) })) };
}
