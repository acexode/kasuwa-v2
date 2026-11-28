import type { WorkflowStep, WorkflowTrigger } from './api';

export type Def = { trigger: WorkflowTrigger; steps: WorkflowStep[] };
export type FlowNode = { id: string; type: 'trigger' | 'step'; position: { x: number; y: number }; data: { label: string; kind: string; stepId?: string } };
export type FlowEdge = { id: string; source: string; target: string; sourceHandle?: string; label?: string };

export const TRIGGER_NODE_ID = '__trigger__';

/** Layout: longest-path depth gives the column; siblings stack in rows. Deterministic, no layout library. */
export function layout(def: Def): Record<string, { x: number; y: number }> {
  const depth = new Map<string, number>();
  const byId = new Map(def.steps.map((s) => [s.id, s]));
  const children = (s: WorkflowStep) => [...s.nextStepIds, ...(s.branches?.true ?? []), ...(s.branches?.false ?? []), ...(s.body ?? [])];
  const visit = (id: string, d: number, seen: Set<string>) => {
    if (seen.has(id)) return;
    if ((depth.get(id) ?? -1) >= d) return;
    depth.set(id, d);
    const s = byId.get(id);
    if (s) for (const c of children(s)) visit(c, d + 1, new Set(seen).add(id));
  };
  for (const id of def.trigger.nextStepIds) visit(id, 1, new Set());
  const rows = new Map<number, number>();
  const pos: Record<string, { x: number; y: number }> = { [TRIGGER_NODE_ID]: { x: 0, y: 0 } };
  for (const s of def.steps) {
    const d = depth.get(s.id) ?? 1;
    const r = rows.get(d) ?? 0;
    rows.set(d, r + 1);
    pos[s.id] = { x: d * 260, y: r * 120 };
  }
  return pos;
}

export function toFlow(def: Def, positions?: Record<string, { x: number; y: number }>): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const pos = { ...layout(def), ...positions };
  const nodes: FlowNode[] = [
    { id: TRIGGER_NODE_ID, type: 'trigger', position: pos[TRIGGER_NODE_ID]!, data: { label: def.trigger.type, kind: 'trigger' } },
    ...def.steps.map((s) => ({ id: s.id, type: 'step' as const, position: pos[s.id] ?? { x: 0, y: 0 }, data: { label: s.name || s.type, kind: s.type, stepId: s.id } })),
  ];
  const edges: FlowEdge[] = [];
  const add = (source: string, target: string, sourceHandle?: string, label?: string) => edges.push({ id: `${source}:${sourceHandle ?? 'next'}->${target}`, source, target, sourceHandle, label });
  for (const t of def.trigger.nextStepIds) add(TRIGGER_NODE_ID, t, 'next');
  for (const s of def.steps) {
    for (const t of s.nextStepIds) add(s.id, t, 'next');
    for (const t of s.branches?.true ?? []) add(s.id, t, 'true', 'true');
    for (const t of s.branches?.false ?? []) add(s.id, t, 'false', 'false');
    for (const t of s.body ?? []) add(s.id, t, 'body', 'each');
  }
  return { nodes, edges };
}

const uniq = (a: string[], v: string) => (a.includes(v) ? a : [...a, v]);

/** Adds an edge from the canvas to the definition. Handles: next | true | false | body. */
export function connect(def: Def, source: string, target: string, handle: string | null | undefined): Def {
  if (source === target) return def;
  if (source === TRIGGER_NODE_ID) return { ...def, trigger: { ...def.trigger, nextStepIds: uniq(def.trigger.nextStepIds, target) } };
  return {
    ...def,
    steps: def.steps.map((s) => {
      if (s.id !== source) return s;
      if (handle === 'true' || handle === 'false') return { ...s, branches: { true: s.branches?.true ?? [], false: s.branches?.false ?? [], [handle]: uniq(s.branches?.[handle] ?? [], target) } };
      if (handle === 'body') return { ...s, body: uniq(s.body ?? [], target) };
      return { ...s, nextStepIds: uniq(s.nextStepIds, target) };
    }),
  };
}

export function disconnect(def: Def, edgeId: string): Def {
  const { edges } = toFlow(def);
  const e = edges.find((x) => x.id === edgeId);
  if (!e) return def;
  const rm = (a: string[]) => a.filter((x) => x !== e.target);
  if (e.source === TRIGGER_NODE_ID) return { ...def, trigger: { ...def.trigger, nextStepIds: rm(def.trigger.nextStepIds) } };
  return {
    ...def,
    steps: def.steps.map((s) => {
      if (s.id !== e.source) return s;
      if (e.sourceHandle === 'true' || e.sourceHandle === 'false') return { ...s, branches: { true: s.branches?.true ?? [], false: s.branches?.false ?? [], [e.sourceHandle]: rm(s.branches?.[e.sourceHandle] ?? []) } };
      if (e.sourceHandle === 'body') return { ...s, body: rm(s.body ?? []) };
      return { ...s, nextStepIds: rm(s.nextStepIds) };
    }),
  };
}

export function newStepId(def: Def): string {
  let n = def.steps.length + 1;
  while (def.steps.some((s) => s.id === `step_${n}`)) n++;
  return `step_${n}`;
}

export function addStep(def: Def, type: string, after?: string): { def: Def; id: string } {
  const id = newStepId(def);
  const step: WorkflowStep = {
    id, name: '', type, settings: {}, nextStepIds: [], retries: 0, continueOnFailure: false,
    ...(type === 'if_else' ? { branches: { true: [], false: [] } } : {}),
    ...(type === 'iterator' ? { body: [] } : {}),
  };
  let next: Def = { ...def, steps: [...def.steps, step] };
  if (after) next = connect(next, after, id, 'next');
  else if (def.steps.length === 0 || def.trigger.nextStepIds.length === 0) next = connect(next, TRIGGER_NODE_ID, id, 'next');
  return { def: next, id };
}

export function removeStep(def: Def, id: string): Def {
  const rm = (a: string[]) => a.filter((x) => x !== id);
  return {
    trigger: { ...def.trigger, nextStepIds: rm(def.trigger.nextStepIds) },
    steps: def.steps.filter((s) => s.id !== id).map((s) => ({
      ...s,
      nextStepIds: rm(s.nextStepIds),
      branches: s.branches ? { true: rm(s.branches.true), false: rm(s.branches.false) } : undefined,
      body: s.body ? rm(s.body) : undefined,
    })),
  };
}

export function duplicateStep(def: Def, id: string): { def: Def; id: string } {
  const src = def.steps.find((s) => s.id === id);
  if (!src) return { def, id };
  const nid = newStepId(def);
  return { def: { ...def, steps: [...def.steps, { ...structuredClone(src), id: nid, name: src.name ? `${src.name} copy` : '', nextStepIds: [], branches: src.branches ? { true: [], false: [] } : undefined, body: src.body ? [] : undefined }] }, id: nid };
}

/** Steps upstream of `id` (reachable backwards from it): the variables the picker may offer. */
export function upstreamSteps(def: Def, id: string): WorkflowStep[] {
  const parents = new Map<string, string[]>();
  const link = (from: string, to: string) => parents.set(to, [...(parents.get(to) ?? []), from]);
  for (const t of def.trigger.nextStepIds) link(TRIGGER_NODE_ID, t);
  for (const s of def.steps) for (const t of [...s.nextStepIds, ...(s.branches?.true ?? []), ...(s.branches?.false ?? []), ...(s.body ?? [])]) link(s.id, t);
  const seen = new Set<string>();
  const walk = (n: string) => { for (const p of parents.get(n) ?? []) if (!seen.has(p)) { seen.add(p); walk(p); } };
  walk(id);
  return def.steps.filter((s) => seen.has(s.id));
}

const OUTPUT_HINTS: Record<string, string[]> = {
  create_record: ['id', 'record'], update_record: ['id', 'record'], upsert_record: ['id', 'record', 'created'],
  find_records: ['records', 'count', 'first'], pick_record: ['id', 'record'], send_email: ['messageId'],
  create_task: ['id'], http_request: ['status', 'body', 'headers'], approval: ['requestId', 'decision'], form: ['fields'],
};

/** Insertable variable tokens for the picker, e.g. `{{steps.step_1.output.id}}`. */
export function variableOptions(def: Def, id: string): { label: string; token: string }[] {
  const out: { label: string; token: string }[] = [{ label: 'trigger.record', token: '{{trigger.record}}' }, { label: 'trigger.recordId', token: '{{trigger.recordId}}' }];
  for (const s of upstreamSteps(def, id)) {
    for (const k of OUTPUT_HINTS[s.type] ?? []) out.push({ label: `${s.name || s.id} > ${k}`, token: `{{steps.${s.id}.output.${k}}}` });
    if (!OUTPUT_HINTS[s.type]) out.push({ label: `${s.name || s.id} > output`, token: `{{steps.${s.id}.output}}` });
  }
  const parent = def.steps.find((s) => (s.body ?? []).includes(id));
  if (parent) out.push({ label: 'iterator.item', token: '{{iterator.item}}' }, { label: 'iterator.index', token: '{{iterator.index}}' });
  return out;
}

/** Where a new step goes: after the trigger or a step, on its own handle. */
export type InsertPoint = { after: string; handle: 'next' | 'true' | 'false' | 'body' };

/** Inserts a step at a point and re-parents whatever followed it, so "+" between two steps splices rather than forks. */
export function insertStep(def: Def, type: string, at: InsertPoint): { def: Def; id: string } {
  const id = newStepId(def);
  const step: WorkflowStep = {
    id, name: '', type, settings: {}, nextStepIds: [], retries: 0, continueOnFailure: false,
    ...(type === 'if_else' ? { branches: { true: [], false: [] } } : {}),
    ...(type === 'iterator' ? { body: [] } : {}),
  };
  const swap = (cur: string[]) => { step.nextStepIds = cur; return [id]; };
  if (at.after === TRIGGER_NODE_ID) {
    return { def: { trigger: { ...def.trigger, nextStepIds: swap(def.trigger.nextStepIds) }, steps: [...def.steps, step] }, id };
  }
  const steps = def.steps.map((s) => {
    if (s.id !== at.after) return s;
    if (at.handle === 'true' || at.handle === 'false') return { ...s, branches: { true: s.branches?.true ?? [], false: s.branches?.false ?? [], [at.handle]: swap(s.branches?.[at.handle] ?? []) } };
    if (at.handle === 'body') return { ...s, body: swap(s.body ?? []) };
    return { ...s, nextStepIds: swap(s.nextStepIds) };
  });
  return { def: { ...def, steps: [...steps, step] }, id };
}
