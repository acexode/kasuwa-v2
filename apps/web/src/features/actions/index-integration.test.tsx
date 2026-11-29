import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import actions from '../../../messages/en/actions.json';
import filter from '../../../messages/en/filter.json';
import objectsMsgs from '../../../messages/en/objects.json';
import recordPage from '../../../messages/en/recordPage.json';
import views from '../../../messages/en/views.json';
import '@/features/actions/register';
import { ObjectIndexPage } from '@/features/views/object-index-page';
import type { ViewDto } from '@/features/views/model';
import { CommandMenu } from '@/shell/command-menu';
import { setCommandMenuOpen } from '@/shell/command-menu-state';
import { ActionsTarget, PageChromeProvider } from '@/shell/page-chrome';
import { getCommands, registerCommand } from '@/shell/registry/commands';
import { closeSidePanel, getSidePanelStack } from '@/shell/registry/side-panels';
import { setTenant } from '@/lib/api';
import { server } from '@/test/msw';
import { router, search } from '@/test/navigation-mock';
import { messages, renderApp } from '@/test/render';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/objects/company', useParams: () => ({ tenant: 'acme' }) };
});

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1200 });
});

const msgs = { ...messages, actions, filter, objects: objectsMsgs, recordPage, views };
const field = (apiName: string, type = 'TEXT', extra: Record<string, unknown> = {}) => ({
  id: `f-${apiName}`, objectId: 'o', apiName, label: apiName[0]!.toUpperCase() + apiName.slice(1), type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 0, ...extra,
});
const company = {
  id: 'o', apiName: 'company', labelSingular: 'Company', labelPlural: 'Companies', icon: 'building', isSystem: false, isCustom: false, isActive: true, labelIdentifierField: 'name',
  fields: [field('name', 'TEXT', { position: 1 }), field('employees', 'NUMBER', { position: 2 }), field('ownerId', 'RELATION', { position: 3 })],
};
const view: ViewDto = { id: 'v1', objectId: 'o', name: 'All companies', type: 'TABLE', icon: null, position: 0, visibility: 'SHARED', ownerMemberId: null, sharedWith: { roles: [], teams: [], programmes: [] }, filter: {}, sorts: [], groupBy: [], settings: {}, isDefault: true, fields: [] } as unknown as ViewDto;
const rows = [{ id: 'r1', name: 'Acme', employees: 10, updatedAt: 'u1' }, { id: 'r2', name: 'Globex', employees: 50, updatedAt: 'u2' }];
const page = (data: unknown[]) => HttpResponse.json({ data, pageInfo: { endCursor: null, hasNextPage: false }, totalCount: data.length });

type Opts = { flags?: string[]; access?: Record<string, boolean>; records?: unknown[]; onQuery?: (b: Record<string, unknown>) => void };
function mock(o: Opts = {}) {
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/tenant', () => HttpResponse.json({ data: { me: { permissionFlags: o.flags ?? ['IMPORT_CSV', 'EXPORT_CSV', 'WORKFLOWS'] } } })),
    http.get('/api/v1/tenant/object-access', () => HttpResponse.json({ data: { company: { read: true, create: true, update: true, softDelete: true, destroy: true, ...o.access } } })),
    http.get('/api/v1/navigation', () => HttpResponse.json({ data: { tenant: [], personal: [] } })),
    http.get('/api/v1/metadata/objects', () => page([company])),
    http.get('/api/v1/views', () => page([view])),
    http.get('/api/v1/dashboards', () => page([{ id: 'd1', name: 'Pipeline' }])),
    http.post('/api/v1/records/company/query', async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      o.onQuery?.(body);
      return page(o.records ?? rows);
    }),
    http.post('/api/v1/records/company/aggregate', () => HttpResponse.json({ data: [] })),
  );
}

const renderPage = () =>
  renderApp(
    <PageChromeProvider>
      <ActionsTarget />
      <ObjectIndexPage object="company" />
    </PageChromeProvider>,
    { msgs },
  );

beforeEach(() => { closeSidePanel(); search.delete('deleted'); router.replace.mockClear(); router.push.mockClear(); });
afterEach(() => { closeSidePanel(); setCommandMenuOpen(false); search.delete('deleted'); });

describe('ObjectIndexPage creation and options', () => {
  it('creates a record from the inline new row and opens it', async () => {
    mock();
    let body: unknown;
    server.use(http.post('/api/v1/records/company', async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ data: { id: 'new-1', name: 'Initech' } }, { status: 201 });
    }));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /^New company/ }));
    const input = await screen.findByRole('textbox', { name: 'Name of the new Company' });
    await userEvent.type(input, 'Initech{Enter}');
    await waitFor(() => expect(body).toEqual({ name: 'Initech' }));
    await waitFor(() => expect(screen.queryByTestId('inline-new-row')).not.toBeInTheDocument());
    expect(getSidePanelStack().at(-1)).toMatchObject({ pageId: 'record.preview', props: { object: 'company', id: 'new-1' } });
  });

  it('opens the side-panel form from the caret menu', async () => {
    mock();
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'More ways to create' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Create with form' }));
    expect(getSidePanelStack().at(-1)).toMatchObject({ pageId: 'actions.create', props: { object: 'company' } });
  });

  it('hides Create when the user cannot create records', async () => {
    mock({ access: { create: false } });
    renderPage();
    await screen.findByRole('button', { name: 'Options' });
    await waitFor(() => expect(screen.queryByRole('button', { name: /^New company/ })).not.toBeInTheDocument());
  });

  it('the options menu offers import, export and deleted records, and imports', async () => {
    mock();
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Options' }));
    const menu = await screen.findByRole('menu');
    for (const name of ['Import records', 'Export view', 'See deleted records', 'Edit fields', 'Group by', 'Compact mode: off', 'Copy link', 'Add view to favourites']) {
      expect(within(menu).getByRole('menuitem', { name })).toBeInTheDocument();
    }
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Import records' }));
    expect(router.push).toHaveBeenCalledWith('/acme/objects/company/import');
  });

  it('hides import and export without the flags', async () => {
    mock({ flags: [] });
    renderPage();
    await screen.findByRole('button', { name: /^New company/ });
    await waitFor(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Options' }));
      const menu = await screen.findByRole('menu');
      expect(within(menu).queryByRole('menuitem', { name: 'Import records' })).not.toBeInTheDocument();
      expect(within(menu).queryByRole('menuitem', { name: 'Export view' })).not.toBeInTheDocument();
    });
  });

  it('switches to the trash view through the URL', async () => {
    mock();
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Options' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'See deleted records' }));
    expect(router.replace).toHaveBeenCalledWith(expect.stringContaining('deleted=1'), { scroll: false });
  });

  it('queries deleted records only in the trash and offers restore, not create', async () => {
    search.set('deleted', '1');
    const queries: Record<string, unknown>[] = [];
    mock({ onQuery: (b) => queries.push(b) });
    renderPage();
    expect(await screen.findByRole('heading', { name: /Deleted Companies/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to Companies' })).toBeInTheDocument();
    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    expect(queries[0]).toMatchObject({ withDeleted: true });
    expect(JSON.stringify(queries[0]!.filter)).toContain('deletedAt');
    expect(screen.queryByRole('button', { name: /^New company/ })).not.toBeInTheDocument();
  });
});

describe('selection actions in the index', () => {
  it('shows the action bar for selected rows and publishes selection commands', async () => {
    mock();
    renderPage();
    const box = (await screen.findAllByRole('checkbox'))[1]!;
    await userEvent.click(box);
    const bar = await screen.findByRole('toolbar', { name: 'Actions for selected records' });
    expect(bar).toHaveTextContent('1 selected');
    for (const name of ['Delete', 'Assign owner', 'Add to favourites', 'Export', 'Run workflow']) {
      expect(await within(bar).findByRole('button', { name })).toBeInTheDocument();
    }
    expect(within(bar).queryByRole('button', { name: 'Merge' })).not.toBeInTheDocument();
    await waitFor(() => expect(getCommands().some((c) => c.id === 'actions.selection.delete')).toBe(true));
  });

  it('offers merge once two rows are selected', async () => {
    mock();
    renderPage();
    const boxes = await screen.findAllByRole('checkbox');
    await userEvent.click(boxes[1]!);
    await userEvent.click(boxes[2]!);
    const bar = await screen.findByRole('toolbar', { name: 'Actions for selected records' });
    expect(await within(bar).findByRole('button', { name: 'Merge' })).toBeInTheDocument();
  });
});

describe('command menu', () => {
  const seed = () => {
    setTenant('acme');
    mock({ flags: ['EXPORT_CSV'] });
    // A legacy command registered by another feature, gated through the flag table.
    registerCommand({ id: 'settings.audit', label: 'Audit log', scope: 'global', run: () => undefined });
    registerCommand({ id: 'views.import', label: 'Import records…', scope: 'global', run: () => undefined });
    registerCommand({ id: 'views.export', label: 'Export records…', scope: 'global', run: () => undefined });
  };

  it('lists Create commands per object and hides commands the user may not run', async () => {
    seed();
    renderApp(<CommandMenu />, { msgs });
    setCommandMenuOpen(true);
    expect(await screen.findByRole('option', { name: /Create Company/ })).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: /Export records/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('option', { name: /Audit log/ })).not.toBeInTheDocument());
    expect(screen.queryByRole('option', { name: /Import records…/ })).not.toBeInTheDocument();
  });

  it('adds object commands on an object page and navigates to dashboards', async () => {
    seed();
    renderApp(<CommandMenu />, { msgs });
    setCommandMenuOpen(true);
    expect(await screen.findByRole('option', { name: /See deleted records/ })).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: /Go to dashboard: Pipeline/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: /Go to dashboard: Pipeline/ }));
    expect(router.push).toHaveBeenCalledWith('/acme/dashboards/d1');
  });

  it('opens the create form from the Create command', async () => {
    seed();
    renderApp(<CommandMenu />, { msgs });
    setCommandMenuOpen(true);
    await userEvent.click(await screen.findByRole('option', { name: /Create Company/ }));
    expect(getSidePanelStack().at(-1)).toMatchObject({ pageId: 'actions.create', props: { object: 'company' } });
  });
});
