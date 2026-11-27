/** Pure rules for which record / selection actions are offered. UI and commands both call this so they never disagree. */

export type ActionId = 'update' | 'assignOwner' | 'favourite' | 'merge' | 'runWorkflow' | 'export' | 'delete' | 'restore' | 'destroy';

export type ActionInputs = {
  /** Number of selected records (or all matching). */
  count: number;
  /** True when the selection is "all N matching" rather than explicit ids. */
  allMatching?: boolean;
  /** Showing the trash view. */
  trash?: boolean;
  hasOwnerField: boolean;
  has: (flag: string) => boolean;
  can: (action: 'update' | 'softDelete' | 'destroy' | 'create') => boolean;
};

export const MERGE_MIN = 2;
export const MERGE_MAX = 10;
export const FAVOURITE_MAX = 25;

export function availableActions(i: ActionInputs): ActionId[] {
  if (i.count < 1) return [];
  const out: ActionId[] = [];
  if (i.trash) {
    if (i.can('softDelete')) out.push('restore');
    if (i.can('destroy')) out.push('destroy');
    return out;
  }
  if (i.can('update')) out.push('update');
  if (i.can('update') && i.hasOwnerField) out.push('assignOwner');
  if (!i.allMatching && i.count <= FAVOURITE_MAX) out.push('favourite');
  if (!i.allMatching && i.count >= MERGE_MIN && i.count <= MERGE_MAX && i.can('update') && i.can('softDelete')) out.push('merge');
  if (i.has('WORKFLOWS')) out.push('runWorkflow');
  if (i.has('EXPORT_CSV')) out.push('export');
  if (i.can('softDelete')) out.push('delete');
  return out;
}

/** Value for a title field when creating from a single typed name. */
export function titleValue(type: string | undefined, text: string): unknown {
  const t = text.trim();
  if (type === 'FULL_NAME') {
    const [first = '', ...rest] = t.split(/\s+/);
    return { firstName: first, lastName: rest.join(' ') };
  }
  return t;
}
