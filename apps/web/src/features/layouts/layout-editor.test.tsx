import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { objectMeta, renderS4 } from '@/features/record-page/test-utils';
import '@/features/layouts/register';
import { server } from '@/test/msw';
import { addTab, addWidget, editorStore, moveWidget, removeTab, removeWidget, resizeWidget, snapWidth, startEditing, stopEditing } from './editor-state';
import { LayoutEditor } from './layout-editor';
import { describeAssignment } from './layout-assignment';
import { toInput, type Layout } from './types';
import { useSaveLayout } from './use-layouts';
import { getWidget, registerCustomWidget, registerWidget } from './widget-registry';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const layout = (): Layout => ({
  id: 'l1', name: 'Company page', type: 'RECORD_PAGE', objectId: 'o', recordTypeId: null, roleIds: [], programmeIds: [], isDefault: false,
  tabs: [
    { id: 'a', title: 'Home', layoutMode: 'vertical', position: 0, widgets: [
      { id: 'w1', type: 'FIELDS', title: 'Fields', config: {}, grid: { x: 0, y: 0, w: 12, h: 6 }, position: 0 },
      { id: 'w2', type: 'TASKS', title: 'Tasks', config: {}, grid: { x: 0, y: 6, w: 12, h: 6 }, position: 1 },
    ] },
    { id: 'b', title: 'Notes', layoutMode: 'vertical', position: 1, widgets: [] },
  ],
});

beforeEach(() => {
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/roles', () => HttpResponse.json({ data: [{ id: 'r-sales', label: 'Sales' }, { id: 'r-admin', label: 'Admin' }] })),
    http.get('/api/v1/programmes', () => HttpResponse.json({ data: [{ id: 'p-lagos', name: 'Lagos' }] })),
    http.get('/api/v1/metadata/objects/o/record-types', () => HttpResponse.json({ data: [{ id: 'rt-ent', apiName: 'enterprise', label: 'Enterprise' }] })),
  );
});

const ids = () => editorStore.get().draft!.tabs[0]!.widgets.map((w) => w.id);

describe('editor state', () => {
  beforeEach(() => startEditing(layout()));
  afterEach(() => stopEditing());

  it('does not mutate the saved layout', () => {
    const original = layout();
    startEditing(original);
    addTab('Extra');
    expect(original.tabs).toHaveLength(2);
    expect(editorStore.get().draft!.tabs).toHaveLength(3);
  });

  it('adds, moves and removes widgets and tabs', () => {
    addWidget('a', 'NOTES', 'Notes');
    expect(editorStore.get().draft!.tabs[0]!.widgets).toHaveLength(3);
    moveWidget('a', 'w2', 0);
    expect(ids().slice(0, 2)).toEqual(['w2', 'w1']);
    removeWidget('a', 'w1');
    expect(ids()).not.toContain('w1');
    removeTab('b');
    expect(editorStore.get().draft!.tabs.map((t) => t.id)).toEqual(['a']);
  });

  it('snaps widths to column steps and clamps heights', () => {
    expect([1, 3, 5, 7, 11, 12, 20].map(snapWidth)).toEqual([3, 3, 4, 6, 12, 12, 12]);
    resizeWidget('w1', { w: 5.4, h: 100 });
    const w = editorStore.get().draft!.tabs[0]!.widgets[0]!;
    expect(w.grid.w).toBe(6);
    expect(w.grid.h).toBe(40);
  });

  it('serialises positions for the API', () => {
    moveWidget('a', 'w2', 0);
    const input = toInput(editorStore.get().draft!);
    expect(input.tabs[0]!.widgets.map((w) => [w.type, w.position])).toEqual([['TASKS', 0], ['FIELDS', 1]]);
    expect(JSON.stringify(input)).not.toContain('"id"');
  });

});

describe('LayoutEditor', () => {
  const ctx = { object: 'company', objectMeta: objectMeta as never, recordId: 'r', record: { id: 'r' } };
  afterEach(() => act(() => stopEditing()));

  it('lets the user add a widget, rename a tab, resize via select and save', async () => {
    startEditing(layout());
    const onSave = vi.fn();
    renderS4(<LayoutEditor ctx={ctx} onSave={onSave} onCancel={() => undefined} />);
    expect(screen.getByText('Editing layout: Company page')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add widget' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Files' }));
    expect(editorStore.get().draft!.tabs[0]!.widgets.map((w) => w.type)).toEqual(['FIELDS', 'TASKS', 'FILES']);

    const title = screen.getByRole('textbox', { name: 'Tab title' });
    await userEvent.clear(title);
    await userEvent.type(title, 'Overview');
    expect(editorStore.get().draft!.tabs[0]!.title).toBe('Overview');

    await userEvent.click(screen.getByRole('button', { name: 'Remove Tasks' }));
    expect(ids()).not.toContain('w2');

    await userEvent.click(screen.getByRole('button', { name: 'Save layout' }));
    expect(onSave).toHaveBeenCalled();
  });

  it('moves widgets with the keyboard buttons and adds tabs', async () => {
    startEditing(layout());
    renderS4(<LayoutEditor ctx={ctx} onSave={() => undefined} onCancel={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: 'Move Tasks earlier' }));
    expect(ids()).toEqual(['w2', 'w1']);
    await userEvent.type(screen.getByRole('textbox', { name: 'New tab name' }), 'Extras');
    await userEvent.click(screen.getByRole('button', { name: 'Add tab' }));
    expect(editorStore.get().draft!.tabs.map((t) => t.title)).toEqual(['Home', 'Notes', 'Extras']);
    expect(within(screen.getByRole('tablist')).getByRole('tab', { name: 'Extras', selected: true })).toBeInTheDocument();
  });

  it('shows a placeholder for widget types nobody registered', async () => {
    startEditing({ ...layout(), tabs: [{ id: 'a', title: 'Home', layoutMode: 'vertical', position: 0, widgets: [{ id: 'x', type: 'NOPE' as never, title: 'Cal', config: {}, grid: { x: 0, y: 0, w: 12, h: 4 }, position: 0 }] }] });
    renderS4(<LayoutEditor ctx={ctx} onSave={() => undefined} onCancel={() => undefined} />);
    expect(screen.getByText('The NOPE widget is not available in this workspace.')).toBeInTheDocument();
  });
});

describe('widget registry and saving', () => {
  it('lets other streams register widget types', () => {
    const C = () => null;
    const type = 'NOPE' as never;
    expect(getWidget(type)).toBeUndefined();
    const off = registerWidget(type, C, { label: 'Nope' });
    expect(getWidget(type)).toBe(C);
    off();
    expect(getWidget(type)).toBeUndefined();
    registerCustomWidget('mine', C);
    expect(getWidget('CUSTOM', { component: 'mine' })).toBe(C);
  });

  it('forks a default layout on save instead of editing the shared one', async () => {
    let seen: { method: string; url: string; body: { name: string } } | null = null;
    server.use(
      http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
      http.post('/api/v1/layouts', async ({ request }) => { seen = { method: 'POST', url: request.url, body: (await request.json()) as never }; return HttpResponse.json({ data: layout() }); }),
      http.put('/api/v1/layouts/l1', async ({ request }) => { seen = { method: 'PUT', url: request.url, body: (await request.json()) as never }; return HttpResponse.json({ data: layout() }); }),
    );
    const qc = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useSaveLayout(), { wrapper });
    act(() => result.current.mutate({ ...layout(), isDefault: true }));
    await waitFor(() => expect(seen?.method).toBe('POST'));
    expect(seen!.body.name).toBe('Company page (custom)');
    act(() => result.current.mutate(layout()));
    await waitFor(() => expect(seen?.method).toBe('PUT'));
  });
});

describe('layout assignment', () => {
  const ctx = { object: 'company', objectMeta: objectMeta as never, recordId: 'r', record: { id: 'r' } };
  it('assigns the draft to roles, programmes and a record type', async () => {
    startEditing(layout());
    renderS4(<LayoutEditor ctx={ctx} onSave={() => undefined} onCancel={() => undefined} />);
    const group = screen.getByRole('group', { name: 'Who sees this layout' });
    expect(within(group).getByText('Empty: shown to every role')).toBeInTheDocument();

    await userEvent.click(within(group).getByRole('combobox', { name: 'Roles' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Sales' }));
    expect(editorStore.get().draft!.roleIds).toEqual(['r-sales']);

    await userEvent.click(within(group).getByRole('combobox', { name: 'Programmes' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Lagos' }));
    expect(editorStore.get().draft!.programmeIds).toEqual(['p-lagos']);

    await userEvent.click(await within(group).findByRole('combobox', { name: 'Record type' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Enterprise' }));
    expect(editorStore.get().draft!.recordTypeId).toBe('rt-ent');

    await userEvent.clear(within(group).getByLabelText('Layout name'));
    await userEvent.type(within(group).getByLabelText('Layout name'), 'Enterprise page');
    expect(editorStore.get().draft!.name).toBe('Enterprise page');
    // The assignment travels with the saved body.
    expect(toInput(editorStore.get().draft!)).toMatchObject({ name: 'Enterprise page', roleIds: ['r-sales'], programmeIds: ['p-lagos'], recordTypeId: 'rt-ent' });
  });

  it('describes a layout without targeting as for everyone', () => {
    expect(describeAssignment({ roleIds: [], programmeIds: [], recordTypeId: null })).toBe('everyone');
    expect(describeAssignment({ roleIds: ['x'], programmeIds: [], recordTypeId: null })).toBe('targeted');
  });
});
