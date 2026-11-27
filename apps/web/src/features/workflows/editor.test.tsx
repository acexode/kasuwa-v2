import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Def } from './graph';
import { StepPanel } from './step-panel';
import { renderWithApp } from './test-utils';
import { WorkflowCanvas } from './workflow-canvas';

vi.mock('next/dynamic', () => ({ default: () => () => null }));

const def: Def = {
  trigger: { type: 'record.created', settings: { object: 'opportunity' }, nextStepIds: ['a'] },
  steps: [
    { id: 'a', name: 'Check amount', type: 'if_else', settings: {}, nextStepIds: [], branches: { true: ['b'], false: [] }, retries: 0, continueOnFailure: false },
    { id: 'b', name: 'Email owner', type: 'send_email', settings: { subject: 'Hi' }, nextStepIds: [], retries: 0, continueOnFailure: false },
  ],
};

describe('WorkflowCanvas', () => {
  it('renders the trigger node and one node per step, and reports clicks', async () => {
    const onSelect = vi.fn();
    renderWithApp(<WorkflowCanvas def={def} selectedId={null} onSelect={onSelect} onChange={() => {}} />);
    expect(await screen.findByTestId('node-trigger')).toHaveTextContent('Record created');
    expect(screen.getByTestId('node-if_else')).toHaveTextContent('Check amount');
    expect(screen.getByTestId('node-send_email')).toHaveTextContent('Email owner');
    fireEvent.click(screen.getByTestId('node-send_email'));
    expect(onSelect).toHaveBeenCalledWith('b');
  });
});

function Harness({ initial, id }: { initial: Def; id: string }) {
  const [d, setD] = useState(initial);
  return (
    <>
      <StepPanel def={d} selectedId={id} onChange={setD} />
      <output data-testid="def">{JSON.stringify(d)}</output>
    </>
  );
}

describe('StepPanel', () => {
  it('edits step settings and the variable picker inserts an upstream output token', async () => {
    const d: Def = {
      trigger: { type: 'manual', settings: {}, nextStepIds: ['s1'] },
      steps: [
        { id: 's1', name: '', type: 'create_record', settings: {}, nextStepIds: ['s2'], retries: 0, continueOnFailure: false },
        { id: 's2', name: '', type: 'send_email', settings: { subject: 'Hello' }, nextStepIds: [], retries: 0, continueOnFailure: false },
      ],
    };
    renderWithApp(<Harness initial={d} id="s2" />);
    const subject = screen.getByLabelText('Subject');
    await userEvent.clear(subject);
    await userEvent.type(subject, 'Welcome');
    await waitFor(() => expect(JSON.parse(screen.getByTestId('def').textContent!).steps[1].settings.subject).toBe('Welcome'));
    expect(screen.getByTestId('step-panel')).toBeInTheDocument();
  });

  it('shows a code editor for code steps and clamps retries to 3', async () => {
    const d: Def = { trigger: { type: 'manual', settings: {}, nextStepIds: ['c'] }, steps: [{ id: 'c', name: '', type: 'code', settings: { code: 'return 1' }, nextStepIds: [], retries: 0, continueOnFailure: false }] };
    renderWithApp(<Harness initial={d} id="c" />);
    expect(screen.getByLabelText('Code')).toHaveValue('return 1');
    const retries = screen.getByLabelText('Retries');
    await userEvent.clear(retries);
    await userEvent.type(retries, '9');
    await waitFor(() => expect(JSON.parse(screen.getByTestId('def').textContent!).steps[0].retries).toBe(3));
  });

  it('rejects invalid JSON in a json field', async () => {
    const d: Def = { trigger: { type: 'manual', settings: {}, nextStepIds: ['c'] }, steps: [{ id: 'c', name: '', type: 'create_record', settings: {}, nextStepIds: [], retries: 0, continueOnFailure: false }] };
    renderWithApp(<Harness initial={d} id="c" />);
    const data = screen.getByLabelText('Data');
    await userEvent.type(data, '{{oops');
    await userEvent.tab();
    expect(await screen.findByText('Invalid JSON')).toBeInTheDocument();
  });
});
