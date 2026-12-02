import type { WorkflowStep, WorkflowTrigger } from './api';
import type { Def } from './graph';

export type FieldChange = { path: string; before: unknown; after: unknown };
export type StepStatus = 'added' | 'removed' | 'changed' | 'same';
export type StepDiff = { id: string; status: StepStatus; before?: WorkflowStep; after?: WorkflowStep; changes: FieldChange[] };
export type VersionDiff = {
  trigger: FieldChange[];
  steps: StepDiff[];
  summary: { added: number; removed: number; changed: number };
};

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Dotted leaf paths of a settings object. Arrays are leaves, so reordering a list shows as one change. */
export function flatten(value: unknown, prefix = ''): Record<string, unknown> {
  if (!isObject(value)) return prefix ? { [prefix]: value } : {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (isObject(v) && Object.keys(v).length) Object.assign(out, flatten(v, path));
    else out[path] = v;
  }
  return out;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Every leaf whose value differs between two plain objects, sorted by path. A leaf missing on one side counts as `undefined`. */
export function changesBetween(a: unknown, b: unknown): FieldChange[] {
  const fa = flatten(a);
  const fb = flatten(b);
  const keys = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].sort();
  return keys.filter((k) => !same(fa[k], fb[k])).map((path) => ({ path, before: fa[path], after: fb[path] }));
}

const stepShape = (s: WorkflowStep) => ({
  name: s.name, type: s.type, settings: s.settings, next: s.nextStepIds, ifTrue: s.branches?.true, ifFalse: s.branches?.false, body: s.body, retries: s.retries, continueOnFailure: s.continueOnFailure,
});

const triggerShape = (t: WorkflowTrigger) => ({ type: t.type, settings: t.settings, next: t.nextStepIds });

/** Orders the union of both versions' steps: the newer version's order, with removed steps kept next to where they used to be. */
function orderedIds(from: WorkflowStep[], to: WorkflowStep[]): string[] {
  const ids = to.map((s) => s.id);
  const inTo = new Set(ids);
  from.forEach((s, i) => {
    if (inTo.has(s.id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j -= 1) {
      const idx = ids.indexOf(from[j]!.id);
      if (idx >= 0) { at = idx + 1; break; }
    }
    ids.splice(at, 0, s.id);
  });
  return ids;
}

/** Compares two workflow definitions (older first) step by step, matching steps by id. Pure. */
export function diffDefs(from: Def, to: Def): VersionDiff {
  const a = new Map(from.steps.map((s) => [s.id, s]));
  const b = new Map(to.steps.map((s) => [s.id, s]));
  const steps: StepDiff[] = orderedIds(from.steps, to.steps).map((id) => {
    const before = a.get(id);
    const after = b.get(id);
    if (!before) return { id, status: 'added', after, changes: [] };
    if (!after) return { id, status: 'removed', before, changes: [] };
    const changes = changesBetween(stepShape(before), stepShape(after));
    return { id, status: changes.length ? 'changed' : 'same', before, after, changes };
  });
  return {
    trigger: changesBetween(triggerShape(from.trigger), triggerShape(to.trigger)),
    steps,
    summary: {
      added: steps.filter((s) => s.status === 'added').length,
      removed: steps.filter((s) => s.status === 'removed').length,
      changed: steps.filter((s) => s.status === 'changed').length + (changesBetween(triggerShape(from.trigger), triggerShape(to.trigger)).length ? 1 : 0),
    },
  };
}

/** A short readable form of a value for the diff table. */
export function showValue(v: unknown): string {
  if (v === undefined) return '—';
  if (typeof v === 'string') return v === '' ? '""' : v;
  return JSON.stringify(v);
}
