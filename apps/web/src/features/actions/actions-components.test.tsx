import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Toaster, TrashIcon } from '@kasuwa/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import actions from '../../../messages/en/actions.json';
import recordPage from '../../../messages/en/recordPage.json';
import views from '../../../messages/en/views.json';
import type { FieldMetadata } from '@/lib/contracts';
import { closeSidePanel, getSidePanelStack } from '@/shell/registry/side-panels';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { CreateButton, InlineNewRow } from './create-record';
import { RowContextMenu } from './row-context-menu';
import { SelectionBar } from './selection-bar';
import { useRecordActions, type RecordActionsOptions } from './use-record-actions';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, actions, recordPage, views };
const render = (ui: React.ReactElement) => renderApp(ui, { msgs });
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const page = (data: unknown[]) => HttpResponse.json({ data, pageInfo: { endCursor: null, hasNextPage: false } });

const field = (apiName: string, type: FieldMetadata['type'] = 'TEXT'): FieldMetadata => ({
  id: `f-${apiName}`, objectId: 'o', apiName, label: apiName, type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 0,
});

/** Common endpoints every action hook touches: caller access and navigation favourites. */
const baseHandlers = (flags: string[] = ['EXPORT_CSV', 'WORKFLOWS'], access: Record<string, boolean> = {}) => [
  noRefresh,
  http.get('/api/v1/tenant', () => HttpResponse.json({ data: { me: { permissionFlags: flags } } })),
  http.get('/api/v1/tenant/object-access', () => HttpResponse.json({ data: { company: { read: true, create: true, update: true, softDelete: true, destroy: true, ...access } } })),
  http.get('/api/v1/navigation', () => HttpResponse.json({ data: { tenant: [], personal: [] } })),
];

beforeEach(() => closeSidePanel());
afterEach(() => closeSidePanel());

describe('CreateButton', () => {
  it('creates inline from the main button and opens the form from the caret menu', async () => {
    const onInline = vi.fn();
    const onForm = vi.fn();
    render(<CreateButton label="Company" onInline={onInline} onForm={onForm} />);
    await userEvent.click(screen.getByRole('button', { name: /^New company/ }));
    expect(onInline).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'More ways to create' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Create with form' }));
    expect(onForm).toHaveBeenCalled();
  });
});

describe('InlineNewRow', () => {
  const title = { apiName: 'name', type: 'TEXT' as const };

  it('creates the record on Enter, closes the row and opens the new record in the side panel', async () => {
    let body: unknown;
    server.use(noRefresh, http.post('/api/v1/records/company', async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ data: { id: 'new-1', name: 'Acme' } }, { status: 201 });
    }));
    const onClose = vi.fn();
    render(<InlineNewRow object="company" singular="Company" titleField={title} onClose={onClose} onNeedsForm={vi.fn()} />);
    const input = screen.getByRole('textbox', { name: 'Name of the new Company' });
    expect(input).toHaveFocus();
    await userEvent.type(input, ' Acme {Enter}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(body).toEqual({ name: 'Acme' });
    expect(getSidePanelStack().at(-1)).toMatchObject({ pageId: 'record.preview', props: { object: 'company', id: 'new-1' } });
  });

  it('sends a full-name title as first and last name', async () => {
    let body: unknown;
    server.use(noRefresh, http.post('/api/v1/records/person', async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ data: { id: 'p-1' } }, { status: 201 });
    }));
    render(<InlineNewRow object="person" singular="Person" titleField={{ apiName: 'name', type: 'FULL_NAME' }} onClose={vi.fn()} onNeedsForm={vi.fn()} />);
    await userEvent.type(screen.getByRole('textbox'), 'Ada Lovelace{Enter}');
    await waitFor(() => expect(body).toEqual({ name: { firstName: 'Ada', lastName: 'Lovelace' } }));
  });

  it('hands over to the full form with what was typed when the API wants more fields', async () => {
    server.use(noRefresh, http.post('/api/v1/records/company', () => HttpResponse.json({ type: 'about:blank', title: 'Validation failed', status: 422, errors: [{ field: 'domain', message: 'Required' }] }, { status: 422, headers: { 'content-type': 'application/problem+json' } })));
    const onNeedsForm = vi.fn();
    const onClose = vi.fn();
    render(<InlineNewRow object="company" singular="Company" titleField={title} onClose={onClose} onNeedsForm={onNeedsForm} />);
    await userEvent.type(screen.getByRole('textbox'), 'Acme{Enter}');
    await waitFor(() => expect(onNeedsForm).toHaveBeenCalledWith({ name: 'Acme' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('opens the form straight away when nothing was typed, and Escape cancels', async () => {
    const onNeedsForm = vi.fn();
    const onClose = vi.fn();
    render(<InlineNewRow object="company" singular="Company" titleField={title} onClose={onClose} onNeedsForm={onNeedsForm} />);
    await userEvent.type(screen.getByRole('textbox'), '{Enter}');
    expect(onNeedsForm).toHaveBeenCalledWith({});
    await userEvent.type(screen.getByRole('textbox'), '{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('creates a Kanban card in the chosen column', async () => {
    let body: unknown;
    server.use(noRefresh, http.post('/api/v1/records/deal', async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ data: { id: 'd-1' } }, { status: 201 });
    }));
    render(<InlineNewRow object="deal" singular="Deal" titleField={title} column={{ field: 'stage', options: [{ value: 'NEW', label: 'New' }, { value: 'WON', label: 'Won' }], initial: 'WON' }} onClose={vi.fn()} onNeedsForm={vi.fn()} />);
    await userEvent.type(screen.getByRole('textbox'), 'Big deal{Enter}');
    await waitFor(() => expect(body).toEqual({ name: 'Big deal', stage: 'WON' }));
  });
});

describe('SelectionBar', () => {
  it('shows the count and runs actions', async () => {
    const run = vi.fn();
    const onClear = vi.fn();
    render(<SelectionBar count={3} actions={[{ id: 'delete', label: 'Delete', icon: TrashIcon, danger: true, run }]} onClear={onClear} selectAllCount={40} onSelectAll={vi.fn()} />);
    expect(screen.getByRole('toolbar', { name: 'Actions for selected records' })).toHaveTextContent('3 selected');
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(run).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Select all 40' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(onClear).toHaveBeenCalled();
  });

  it('renders nothing without a selection', () => {
    const { container } = render(<SelectionBar count={0} actions={[]} onClear={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});

function Harness(props: Partial<RecordActionsOptions> & { ids: string[] }) {
  const a = useRecordActions({ object: 'company', fields: [field('name'), field('ownerId', 'RELATION')], ...props });
  return (
    <div>
      <SelectionBar count={props.ids.length} actions={a.actions} onClear={vi.fn()} />
      {a.dialogs}
    </div>
  );
}

describe('useRecordActions', () => {
  it('soft-deletes up to 50 records at once and offers Undo that restores them', async () => {
    let body: unknown;
    let restored: unknown;
    server.use(...baseHandlers(),
      http.post('/api/v1/bulk/company/delete', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { matched: 2, succeeded: 2, failed: [] } }); }),
      http.post('/api/v1/bulk/company/restore', async ({ request }) => { restored = await request.json(); return HttpResponse.json({ data: { matched: 2, succeeded: 2, failed: [] } }); }));
    const onDone = vi.fn();
    render(<><Harness ids={['a', 'b']} onDone={onDone} /><Toaster /></>);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(body).toEqual({ ids: ['a', 'b'] });
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(restored).toEqual({ ids: ['a', 'b'] }));
  });

  it('asks first above 50 records and does nothing when cancelled', async () => {
    const del = vi.fn();
    server.use(...baseHandlers(), http.post('/api/v1/bulk/company/delete', () => { del(); return HttpResponse.json({ data: {} }); }));
    render(<Harness ids={Array.from({ length: 51 }, (_, i) => `r${i}`)} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    expect(del).not.toHaveBeenCalled();
  });

  it('skips the confirmation above 50 records when "Confirm before bulk edits" is off', async () => {
    localStorage.setItem('kasuwa.prefs.v2', JSON.stringify({ confirmBulk: false }));
    let body: { ids?: string[] } = {};
    server.use(...baseHandlers(), http.post('/api/v1/bulk/company/delete', async ({ request }) => { body = (await request.json()) as { ids?: string[] }; return HttpResponse.json({ data: { matched: 51, succeeded: 51, failed: [] } }); }));
    render(<Harness ids={Array.from({ length: 51 }, (_, i) => `r${i}`)} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(body.ids).toHaveLength(51));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    localStorage.clear();
  });

  it('hides actions without permission', async () => {
    server.use(...baseHandlers([], { softDelete: false, update: false }));
    render(<Harness ids={['a']} onExport={vi.fn()} />);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to favourites' })).toBeInTheDocument();
  });

  it('restores and permanently deletes in the trash', async () => {
    const hard: string[] = [];
    let restored: unknown;
    server.use(
      ...baseHandlers(),
      http.post('/api/v1/bulk/company/restore', async ({ request }) => {
        restored = await request.json();
        return HttpResponse.json({ data: { matched: 1, succeeded: 1, failed: [] } });
      }),
      http.delete('/api/v1/records/company/:id', ({ params, request }) => {
        hard.push(`${String(params.id)}?${new URL(request.url).search}`);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    render(<Harness ids={['a', 'b']} trash />);
    expect(await screen.findByRole('button', { name: 'Restore' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Merge' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(restored).toEqual({ ids: ['a', 'b'] }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete permanently' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() => expect(hard).toHaveLength(2));
    expect(hard[0]).toBe('a??hard=true');
  });

  it('merges two records into the chosen survivor and opens it', async () => {
    let body: unknown;
    server.use(
      ...baseHandlers(),
      http.get('/api/v1/metadata/objects', () => page([{ id: 'o', apiName: 'company', labelSingular: 'Company', labelPlural: 'Companies', isSystem: false, isCustom: false, isActive: true, labelIdentifierField: 'name', fields: [field('name')] }])),
      http.post('/api/v1/records/company/query', () => page([{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }])),
      http.post('/api/v1/records/company/merge', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ data: {} });
      }),
    );
    render(<Harness ids={['a', 'b']} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Merge' }));
    const dialog = await screen.findByRole('dialog', { name: 'Merge 2 records' });
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'Beta' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(body).toEqual({ survivorId: 'b', mergeIds: ['a'] }));
    await waitFor(() => expect(getSidePanelStack().at(-1)).toMatchObject({ pageId: 'record.preview', props: { id: 'b' } }));
  });

  it('assigns an owner picked from the member directory', async () => {
    let body: unknown;
    server.use(
      ...baseHandlers(),
      http.get('/api/v1/members/directory', () => HttpResponse.json({ data: [{ id: 'm1', name: 'Ngozi', email: 'n@x.test' }] })),
      http.post('/api/v1/bulk/company/update', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ data: { matched: 1, succeeded: 1, failed: [] } });
      }),
    );
    render(<Harness ids={['a']} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Assign owner' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Owner' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Ngozi' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(body).toEqual({ ids: ['a'], set: { ownerId: 'm1' } }));
  });

  it('starts a manual workflow for the selection', async () => {
    let body: unknown;
    server.use(
      ...baseHandlers(),
      http.get('/api/v1/workflows', () => page([{ id: 'w1', name: 'Send welcome', triggerType: 'manual', activeVersionId: 'v1' }, { id: 'w2', name: 'Nightly', triggerType: 'schedule', activeVersionId: 'v1' }])),
      http.post('/api/v1/workflows/w1/trigger', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ data: [] });
      }),
    );
    render(<Harness ids={['a', 'b']} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Run workflow' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('combobox', { name: 'Workflow' }));
    expect(screen.queryByRole('option', { name: 'Nightly' })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('option', { name: 'Send welcome' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(body).toEqual({ recordIds: ['a', 'b'], object: 'company' }));
  });
});

describe('RowContextMenu', () => {
  const grid = (onSelectOnly = vi.fn(), selection = new Set<string>()) => (
    <RowContextMenu
      enabled rowIds={['r1', 'r2']} selection={selection} onSelectOnly={onSelectOnly}
      items={[{ label: 'Delete', danger: true, onSelect: vi.fn() }]} onOpen={vi.fn()} onOpenFull={vi.fn()}
    >
      <div role="row" aria-rowindex={1}>header</div>
      <div role="row" aria-rowindex={2}><span>first</span></div>
      <div role="row" aria-rowindex={3}><span>second</span></div>
    </RowContextMenu>
  );

  it('opens on right-click of a data row, selects it and runs an action', async () => {
    const onSelectOnly = vi.fn();
    render(grid(onSelectOnly));
    fireEvent.contextMenu(screen.getByText('second'));
    expect(onSelectOnly).toHaveBeenCalledWith('r2');
    const menu = await screen.findByRole('menu', { name: 'Row actions' });
    expect(within(menu).getByRole('menuitem', { name: 'Open in side panel' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Open full page' })).toBeInTheDocument();
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('keeps the selection when the row is already selected, ignores the header and closes on Escape', async () => {
    const onSelectOnly = vi.fn();
    render(grid(onSelectOnly, new Set(['r1'])));
    fireEvent.contextMenu(screen.getByText('header'));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.contextMenu(screen.getByText('first'));
    expect(onSelectOnly).not.toHaveBeenCalled();
    await screen.findByRole('menu');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
  });
});
