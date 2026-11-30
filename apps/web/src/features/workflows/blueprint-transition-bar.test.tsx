import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '@/test/msw';
import { BlueprintTransitionBar } from './blueprint-transition-bar';
import { renderWithApp, useAbsoluteFetch } from './test-utils';

vi.mock('@/shell/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

const tr = (id: string, to: string, requirements = {}) => ({ id, object: 'opportunity', field: 'stage', fromOption: 'new', toOption: to, requirements: { requiredFields: [], requiredAttachments: 0, checklist: [], ...requirements } });

describe('BlueprintTransitionBar', () => {
  beforeEach(() => useAbsoluteFetch());
  afterEach(() => vi.unstubAllGlobals());

  it('shows only the valid next stages from the API', async () => {
    server.use(http.get('*/api/v1/records/opportunity/o1/transitions', () => HttpResponse.json({ data: [{ transition: tr('t1', 'qualified'), missing: [], allowed: true }, { transition: tr('t2', 'lost'), missing: [], allowed: true }], pageInfo: { hasNextPage: false }, totalCount: 2 })));
    renderWithApp(<BlueprintTransitionBar object="opportunity" recordId="o1" field="stage" optionLabels={{ qualified: 'Qualified' }} />);
    expect(await screen.findByRole('button', { name: 'Qualified' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'lost' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'won' })).toBeNull();
  });

  it('moves directly when nothing is missing', async () => {
    let patched: unknown;
    server.use(
      http.get('*/api/v1/records/opportunity/o1/transitions', () => HttpResponse.json({ data: [{ transition: tr('t1', 'qualified'), missing: [], allowed: true }], pageInfo: { hasNextPage: false }, totalCount: 1 })),
      http.patch('*/api/v1/records/opportunity/o1', async ({ request }) => { patched = await request.json(); return HttpResponse.json({ data: {} }); }),
    );
    const onChanged = vi.fn();
    renderWithApp(<BlueprintTransitionBar object="opportunity" recordId="o1" field="stage" onChanged={onChanged} />);
    await userEvent.click(await screen.findByRole('button', { name: 'qualified' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(patched).toEqual({ stage: 'qualified' });
  });

  it('opens a dialog for missing requirements and only enables Move when they are met', async () => {
    let patched: unknown;
    const ticked: unknown[] = [];
    server.use(
      http.get('*/api/v1/records/opportunity/o1/transitions', () => HttpResponse.json({ data: [{ transition: tr('t1', 'proposal'), missing: [{ kind: 'field', field: 'amount' }, { kind: 'checklist', itemId: 'c1', label: 'Pricing reviewed' }], allowed: false }], pageInfo: { hasNextPage: false }, totalCount: 1 })),
      http.post('*/api/v1/records/opportunity/o1/transitions/t1/checklist', async ({ request }) => { ticked.push(await request.json()); return HttpResponse.json({}); }),
      http.patch('*/api/v1/records/opportunity/o1', async ({ request }) => { patched = await request.json(); return HttpResponse.json({ data: {} }); }),
    );
    renderWithApp(<BlueprintTransitionBar object="opportunity" recordId="o1" field="stage" />);
    await userEvent.click(await screen.findByRole('button', { name: /proposal/ }));
    const move = await screen.findByRole('button', { name: 'Move' });
    expect(move).toBeDisabled();
    await userEvent.type(screen.getByLabelText('amount'), '5000');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Pricing reviewed' }));
    expect(move).toBeEnabled();
    await userEvent.click(move);
    await waitFor(() => expect(patched).toEqual({ stage: 'proposal', amount: '5000' }));
    expect(ticked).toEqual([{ itemId: 'c1', done: true }]);
  });

  it('blocks on requirements the dialog cannot satisfy (attachments)', async () => {
    server.use(http.get('*/api/v1/records/opportunity/o1/transitions', () => HttpResponse.json({ data: [{ transition: tr('t1', 'proposal'), missing: [{ kind: 'attachments', needed: 2, have: 1 }], allowed: false }], pageInfo: { hasNextPage: false }, totalCount: 1 })));
    renderWithApp(<BlueprintTransitionBar object="opportunity" recordId="o1" field="stage" />);
    await userEvent.click(await screen.findByRole('button', { name: /proposal/ }));
    expect(await screen.findByText(/Attach 2 file/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move' })).toBeDisabled();
  });

  it('shows the server 422 messages when the write is rejected', async () => {
    server.use(
      http.get('*/api/v1/records/opportunity/o1/transitions', () => HttpResponse.json({ data: [{ transition: tr('t1', 'proposal'), missing: [{ kind: 'field', field: 'amount' }], allowed: false }], pageInfo: { hasNextPage: false }, totalCount: 1 })),
      http.patch('*/api/v1/records/opportunity/o1', () => HttpResponse.json({ type: 'about:blank', title: 'Unprocessable', status: 422, errors: [{ field: 'stage', message: 'Requirements not met' }] }, { status: 422, headers: { 'content-type': 'application/problem+json' } })),
    );
    renderWithApp(<BlueprintTransitionBar object="opportunity" recordId="o1" field="stage" />);
    await userEvent.click(await screen.findByRole('button', { name: /proposal/ }));
    await userEvent.type(await screen.findByLabelText('amount'), '1');
    await userEvent.click(screen.getByRole('button', { name: 'Move' }));
    expect(await screen.findByText('Requirements not met')).toBeInTheDocument();
  });
});
