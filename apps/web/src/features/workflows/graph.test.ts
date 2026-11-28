import { describe, expect, it } from 'vitest';
import { addStep, connect, disconnect, duplicateStep, insertStep, removeStep, toFlow, TRIGGER_NODE_ID, upstreamSteps, variableOptions, type Def } from './graph';

const empty: Def = { trigger: { type: 'manual', settings: {}, nextStepIds: [] }, steps: [] };

describe('workflow graph helpers', () => {
  it('adds steps, auto-connecting the first to the trigger and later ones after the selection', () => {
    const a = addStep(empty, 'create_record');
    expect(a.def.trigger.nextStepIds).toEqual([a.id]);
    const b = addStep(a.def, 'send_email', a.id);
    expect(b.def.steps.find((s) => s.id === a.id)!.nextStepIds).toEqual([b.id]);
    const c = addStep(b.def, 'if_else', b.id);
    expect(c.def.steps.find((s) => s.id === c.id)!.branches).toEqual({ true: [], false: [] });
  });

  it('connects through true/false/body handles and converts to flow edges', () => {
    let d = addStep(empty, 'if_else').def;
    d = addStep(d, 'create_record').def;
    d = addStep(d, 'iterator').def;
    d = connect(d, 'step_1', 'step_2', 'true');
    d = connect(d, 'step_1', 'step_3', 'false');
    d = connect(d, 'step_3', 'step_2', 'body');
    const { nodes, edges } = toFlow(d);
    expect(nodes.map((n) => n.id)).toEqual([TRIGGER_NODE_ID, 'step_1', 'step_2', 'step_3']);
    expect(edges.map((e) => `${e.source}:${e.sourceHandle ?? ''}>${e.target}`)).toEqual(['__trigger__:next>step_1', 'step_1:true>step_2', 'step_1:false>step_3', 'step_3:body>step_2']);
    expect(connect(d, 'step_1', 'step_1', 'true')).toBe(d);
  });

  it('disconnects an edge and removes a step with all its references', () => {
    let d = addStep(empty, 'create_record').def;
    d = addStep(d, 'send_email', 'step_1').def;
    const edge = toFlow(d).edges.find((e) => e.source === 'step_1')!;
    expect(disconnect(d, edge.id).steps[0]!.nextStepIds).toEqual([]);
    const r = removeStep(d, 'step_1');
    expect(r.trigger.nextStepIds).toEqual([]);
    expect(r.steps.map((s) => s.id)).toEqual(['step_2']);
  });

  it('duplicates a step without copying edges', () => {
    const a = addStep(empty, 'http_request');
    const d = duplicateStep(a.def, a.id);
    expect(d.def.steps).toHaveLength(2);
    expect(d.def.steps[1]!.nextStepIds).toEqual([]);
    expect(d.def.steps[1]!.id).not.toBe(a.id);
  });

  it('offers only upstream outputs in the variable picker, plus iterator vars inside a loop body', () => {
    let d = addStep(empty, 'create_record').def;
    d = addStep(d, 'iterator', 'step_1').def;
    d = addStep(d, 'send_email').def;
    d = connect(d, 'step_2', 'step_3', 'body');
    d = addStep(d, 'create_task', 'step_2').def;
    expect(upstreamSteps(d, 'step_3').map((s) => s.id)).toEqual(['step_1', 'step_2']);
    const tokens = variableOptions(d, 'step_3').map((o) => o.token);
    expect(tokens).toContain('{{steps.step_1.output.id}}');
    expect(tokens).toContain('{{iterator.item}}');
    expect(tokens.some((t) => t.includes('step_4'))).toBe(false);
  });
});

describe('insertStep', () => {
  const base: Def = {
    trigger: { type: 'manual', settings: {}, nextStepIds: ['a'] },
    steps: [{ id: 'a', name: '', type: 'if_else', settings: {}, nextStepIds: [], branches: { true: ['b'], false: [] }, retries: 0, continueOnFailure: false }, { id: 'b', name: '', type: 'delay', settings: {}, nextStepIds: [], retries: 0, continueOnFailure: false }],
  };
  it('splices into the trigger edge and keeps the old target downstream', () => {
    const r = insertStep(base, 'send_email', { after: TRIGGER_NODE_ID, handle: 'next' });
    expect(r.def.trigger.nextStepIds).toEqual([r.id]);
    expect(r.def.steps.find((s) => s.id === r.id)!.nextStepIds).toEqual(['a']);
  });
  it('splices into a branch', () => {
    const r = insertStep(base, 'send_email', { after: 'a', handle: 'true' });
    expect(r.def.steps.find((s) => s.id === 'a')!.branches!.true).toEqual([r.id]);
    expect(r.def.steps.find((s) => s.id === r.id)!.nextStepIds).toEqual(['b']);
  });
});
