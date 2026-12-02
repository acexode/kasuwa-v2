import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithApp } from './test-utils';
import type { WorkflowStep, WorkflowVersion } from './api';
import { VersionDiffDialog } from './version-diff';
import { changesBetween, diffDefs, flatten } from './version-diff-model';

const step = (id: string, over: Partial<WorkflowStep> = {}): WorkflowStep => ({ id, name: id, type: 'send_email', settings: {}, nextStepIds: [], retries: 0, continueOnFailure: false, ...over });
const trigger = { type: 'manual', settings: { object: 'person' }, nextStepIds: ['a'] };

describe('workflow version diff', () => {
  it('flattens settings into dotted leaves and finds only real changes', () => {
    expect(flatten({ a: 1, b: { c: 2, d: { e: [1, 2] } } })).toEqual({ a: 1, 'b.c': 2, 'b.d.e': [1, 2] });
    expect(changesBetween({ a: 1, b: { c: 2 } }, { a: 1, b: { c: 3 }, z: 'x' })).toEqual([
      { path: 'b.c', before: 2, after: 3 },
      { path: 'z', before: undefined, after: 'x' },
    ]);
  });

  it('marks steps added, removed, changed and unchanged, matching by id', () => {
    const from = { trigger, steps: [step('a', { settings: { subject: 'Hi' } }), step('b'), step('c')] };
    const to = { trigger, steps: [step('a', { settings: { subject: 'Hello' } }), step('c'), step('d')] };
    const d = diffDefs(from, to);
    expect(d.steps.map((s) => `${s.id}:${s.status}`)).toEqual(['a:changed', 'b:removed', 'c:same', 'd:added']);
    expect(d.steps[0]!.changes).toEqual([{ path: 'settings.subject', before: 'Hi', after: 'Hello' }]);
    expect(d.summary).toEqual({ added: 1, removed: 1, changed: 1 });
  });

  it('reports trigger changes and branch rewiring', () => {
    const d = diffDefs(
      { trigger, steps: [step('a', { type: 'if_else', branches: { true: ['b'], false: [] } }), step('b')] },
      { trigger: { ...trigger, settings: { object: 'company' } }, steps: [step('a', { type: 'if_else', branches: { true: [], false: ['b'] } }), step('b')] },
    );
    expect(d.trigger).toEqual([{ path: 'settings.object', before: 'person', after: 'company' }]);
    expect(d.steps[0]!.changes.map((c) => c.path)).toEqual(['ifFalse', 'ifTrue']);
  });

  it('identical versions have an empty summary', () => {
    const def = { trigger, steps: [step('a')] };
    expect(diffDefs(def, def).summary).toEqual({ added: 0, removed: 0, changed: 0 });
  });
});

const version = (n: number, steps: WorkflowStep[], status: WorkflowVersion['status'] = 'ARCHIVED'): WorkflowVersion => ({ id: `v${n}`, version: n, status, trigger, steps });

describe('VersionDiffDialog', () => {
  it('shows the older and newer version side by side with what changed', async () => {
    const versions = [version(1, [step('a', { name: 'Welcome email', settings: { subject: 'Hi' } }), step('b', { name: 'Old step' })]), version(2, [step('a', { name: 'Welcome email', settings: { subject: 'Hello' } }), step('c', { name: 'New step' })], 'ACTIVE')];
    renderWithApp(<VersionDiffDialog open onOpenChange={() => {}} versions={versions} currentId="v2" />);
    expect(await screen.findByText('1 step added, 1 step removed, 1 change.')).toBeTruthy();
    expect(screen.getByTestId('diff-step-a').dataset.status).toBe('changed');
    expect(screen.getByTestId('diff-step-b').dataset.status).toBe('removed');
    expect(screen.getByTestId('diff-step-c').dataset.status).toBe('added');
    expect(screen.getAllByText('Hi').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Hello').length).toBeGreaterThan(0);
  });

  it('explains when there is nothing to compare', async () => {
    renderWithApp(<VersionDiffDialog open onOpenChange={() => {}} versions={[version(1, [step('a')], 'DRAFT')]} currentId="v1" />);
    expect(await screen.findByText(/Pick two different versions|at least two versions/)).toBeTruthy();
  });
});
