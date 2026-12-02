import { describe, expect, it } from 'vitest';
import { transitionDefSchema, type TransitionDef } from '../shared';
import { checkGatedWrite, listTransitions, type GatingFacts } from './blueprint';
import { UnprocessableEntityException } from '@nestjs/common';
import { createBlueprintHook } from './pre-write-hooks';

const T = (o: { id: string; toOption: string; fromOption: string | null; requirements?: object }): TransitionDef =>
  transitionDefSchema.parse({ object: 'opportunity', field: 'stage', requirements: {}, ...o });

const defs = [
  T({ id: 't1', fromOption: 'new', toOption: 'qualified', requirements: { requiredFields: ['amount', 'contact.email'] } }),
  T({ id: 't2', fromOption: 'qualified', toOption: 'proposal', requirements: { requiredAttachments: 1, checklist: [{ id: 'c1', label: 'Pricing reviewed' }] } }),
  T({ id: 't3', fromOption: 'proposal', toOption: 'won', requirements: { approvalProcessId: 'p1', condition: { amount: { gte: 1000 } }, maxDurationHours: 24 } }),
  T({ id: 't4', fromOption: null, toOption: 'lost' }),
];
const facts = (over: Partial<GatingFacts> = {}) => (record: Record<string, unknown>): GatingFacts => ({ record, attachmentCount: 0, checklistDone: new Set(), approvedProcessIds: new Set(), now: new Date('2026-03-02T00:00:00Z'), ...over });
const base = { now: new Date('2026-03-02T00:00:00Z'), attachmentCount: 0, checklistDone: new Set<string>(), approvedProcessIds: new Set<string>() };

describe('listTransitions', () => {
  it('shows only valid next stages with what is missing', () => {
    const opts = listTransitions(defs, 'opportunity', 'stage', 'new', { ...base, record: { amount: 5 } });
    expect(opts.map((o) => o.transition.toOption).sort()).toEqual(['lost', 'qualified']);
    const q = opts.find((o) => o.transition.toOption === 'qualified')!;
    expect(q.allowed).toBe(false);
    expect(q.missing).toEqual([{ kind: 'field', field: 'contact.email' }]);
    expect(opts.find((o) => o.transition.toOption === 'lost')!.allowed).toBe(true);
  });
  it('reports attachments, checklist, approval, condition and SLA overdue', () => {
    const [o] = listTransitions(defs, 'opportunity', 'stage', 'qualified', { ...base, record: {}, attachmentCount: 0 }).filter((x) => x.transition.toOption === 'proposal');
    expect(o!.missing.map((m) => m.kind)).toEqual(['attachments', 'checklist']);
    const [w] = listTransitions(defs, 'opportunity', 'stage', 'proposal', { ...base, record: { amount: 10 }, enteredStageAt: new Date('2026-02-27T00:00:00Z') }).filter((x) => x.transition.toOption === 'won');
    expect(w!.missing.map((m) => m.kind)).toEqual(['approval', 'condition']);
    expect(w!.overdue).toBe(true);
  });
});

describe('checkGatedWrite', () => {
  const full = { amount: 5000, contact: { email: 'a@b.c' } };
  it('rejects a write that skips a transition', () => {
    const v = checkGatedWrite(defs, 'opportunity', { stage: 'new', ...full }, { stage: 'won' }, facts());
    expect(v).toHaveLength(1);
    expect(v[0]!.message).toMatch(/not allowed/);
  });
  it('rejects when requirements are unmet and allows when met', () => {
    const bad = checkGatedWrite(defs, 'opportunity', { stage: 'new', amount: null }, { stage: 'qualified' }, facts());
    expect(bad[0]!.missing).toEqual([{ kind: 'field', field: 'amount' }, { kind: 'field', field: 'contact.email' }]);
    expect(checkGatedWrite(defs, 'opportunity', { stage: 'new' }, { stage: 'qualified', ...full }, facts())).toEqual([]);
  });
  it('requirements are evaluated against the merged record (patch can supply fields)', () => {
    expect(checkGatedWrite(defs, 'opportunity', { stage: 'new', amount: 1 }, { stage: 'qualified', contact: { email: 'x@y.z' } }, facts())).toEqual([]);
  });
  it('ignores writes not touching the gated field, same-value writes, other objects and ungated fields', () => {
    expect(checkGatedWrite(defs, 'opportunity', { stage: 'new' }, { amount: 1 }, facts())).toEqual([]);
    expect(checkGatedWrite(defs, 'opportunity', { stage: 'new' }, { stage: 'new' }, facts())).toEqual([]);
    expect(checkGatedWrite(defs, 'company', { stage: 'new' }, { stage: 'won' }, facts())).toEqual([]);
  });
  it('wildcard-from transitions work from any stage', () => {
    expect(checkGatedWrite(defs, 'opportunity', { stage: 'proposal' }, { stage: 'lost' }, facts())).toEqual([]);
  });
});

describe('blueprint write hook', () => {
  const applied: string[] = [];
  const port = {
    transitions: async () => defs,
    facts: async () => ({ attachmentCount: 1, checklistDone: new Set(['c1']), approvedProcessIds: new Set<string>() }),
    onApplied: async (_e: unknown, _o: string, _i: string | undefined, a: { id: string }[]) => { applied.push(...a.map((x) => x.id)); },
  };
  const hook = createBlueprintHook(port, () => new Date('2026-03-02T00:00:00Z'));
  const input = (op: 'create' | 'update', before: Record<string, unknown> | null, patch: Record<string, unknown>) => ({ ctx: {} as never, tx: {} as never, object: 'opportunity', op, id: '1', before, patch });

  it('rejects a skipped or unmet transition with 422 and a readable message', async () => {
    const skip = await Promise.resolve(hook.run(input('update', { stage: 'new' }, { stage: 'won' }))).catch((e) => e);
    expect(skip).toBeInstanceOf(UnprocessableEntityException);
    expect(skip.getStatus()).toBe(422);
    const unmet = await Promise.resolve(hook.run(input('update', { stage: 'new' }, { stage: 'qualified' }))).catch((e) => e);
    expect(JSON.stringify(unmet.getResponse())).toMatch(/field \\"amount\\" is required/);
  });
  it('allows satisfied transitions, reports them as applied, and ignores creates', async () => {
    await hook.run(input('update', { stage: 'qualified' }, { stage: 'proposal' }));
    expect(applied).toEqual(['t2']);
    await hook.run(input('create', null, { stage: 'won' }));
    expect(hook.ops).toEqual(['update']);
  });
});

describe('role-limited moves (W23-B)', () => {
  const limited = [T({ id: 'r1', fromOption: 'new', toOption: 'won', requirements: { allowedRoleIds: ['mgr'], createTask: { title: 'Hand over', dueInDays: 2 } } })];
  const run = (roleIds?: string[]) => listTransitions(limited, 'opportunity', 'stage', 'new', { ...base, record: {}, roleIds })[0]!;
  it('blocks a member without an allowed role', () => {
    expect(run(['rep']).missing).toEqual([{ kind: 'role' }]);
    expect(run(['rep', 'mgr']).allowed).toBe(true);
  });
  it('does not check roles when no actor is given', () => {
    expect(run(undefined).allowed).toBe(true);
  });
  it('keeps the task rule on the definition', () => {
    expect(limited[0]!.requirements.createTask).toEqual({ title: 'Hand over', dueInDays: 2 });
  });
});
