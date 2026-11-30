import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { PageChromeProvider, BreadcrumbTarget, ActionsTarget } from '@/shell/page-chrome';
import { server } from '@/test/msw';
import { ShortcutHost } from '@/shell/shortcuts';
import { router, search } from '@/test/navigation-mock';
import '@/features/layouts/register';
import { RecordPage } from './record-page';
import { setRecordNavContext, clearRecordNavContext } from './record-nav';
import { defaultLayout, objectMeta, renderS4 } from './test-utils';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const record = { id: 'rec-2', name: 'Acme Ltd', employees: 40, tier: 'GOLD', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z' };
let patched: unknown[] = [];

function mockApi(overrides: { tier?: string } = {}) {
  patched = [];
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/metadata/objects', () => HttpResponse.json({ data: [objectMeta], pageInfo: { endCursor: null, hasNextPage: false } })),
    http.get('/api/v1/records/company/rec-2', () => HttpResponse.json({ data: { ...record, tier: overrides.tier ?? record.tier } })),
    http.patch('/api/v1/records/company/rec-2', async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      patched.push(body);
      return HttpResponse.json({ data: { ...record, ...body, updatedAt: '2026-01-03T00:00:00Z' } });
    }),
    http.get('/api/v1/records/company', () => HttpResponse.json({ data: [{ id: 'rec-1' }, { id: 'rec-2' }], pageInfo: { endCursor: null, hasNextPage: false } })),
    http.get('/api/v1/layouts/resolve', () => HttpResponse.json({ data: defaultLayout })),
    http.get('/api/v1/navigation', () => HttpResponse.json({ data: { tenant: [], personal: [] } })),
    http.get('/api/v1/notes', () => HttpResponse.json({ data: [] })),
    http.get('/api/v1/blueprint/transitions', () => HttpResponse.json({ data: [], pageInfo: { endCursor: null, hasNextPage: false } })),
    http.get('/api/v1/members/directory', () => HttpResponse.json({ data: [] })),
    http.get('/api/v1/programmes', () => HttpResponse.json({ data: [] })),
  );
}

function page() {
  return renderS4(
    <PageChromeProvider>
      <BreadcrumbTarget />
      <ActionsTarget />
      <RecordPage object="company" id="rec-2" />
    </PageChromeProvider>,
  );
}

describe('RecordPage', () => {
  afterEach(() => clearRecordNavContext());

  it('renders the identifier, tabs from the resolved layout and the fields widget', async () => {
    mockApi();
    page();
    expect(await screen.findByRole('heading', { name: 'Acme Ltd' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Home' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Notes' })).toBeInTheDocument();
    const fields = await screen.findByRole('group', { name: 'Facts' });
    expect(within(fields).getByText('Employees')).toBeInTheDocument();
    // system fields stay out of the card; created is humanised in the System section, and the title is edited in the header
    expect(within(fields).queryByText('Created at')).not.toBeInTheDocument();
    expect(within(fields).queryByText('Name')).not.toBeInTheDocument();
    expect(within(fields).getByText('Created')).toBeInTheDocument();
  });

  it('shows conditional widgets only when the record matches', async () => {
    mockApi({ tier: 'GOLD' });
    const first = page();
    expect(await screen.findByText('Gold only')).toBeInTheDocument();
    first.unmount();
    mockApi({ tier: 'SILVER' });
    page();
    await screen.findByRole('heading', { name: 'Acme Ltd' });
    expect(screen.queryByText('Gold only')).not.toBeInTheDocument();
  });

  it('edits a text field inline and PATCHes only that field', async () => {
    mockApi();
    page();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Name' }));
    const input = screen.getByRole('textbox', { name: 'Name' });
    await userEvent.clear(input);
    await userEvent.type(input, 'Acme Group{Enter}');
    await waitFor(() => expect(patched).toEqual([{ name: 'Acme Group' }]));
    expect(await screen.findByRole('heading', { name: 'Acme Group' })).toBeInTheDocument();
  });

  it('does not PATCH when the value is unchanged, and Escape cancels', async () => {
    mockApi();
    page();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Name' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'x{Escape}');
    expect(patched).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Edit Name' }));
    await userEvent.keyboard('{Enter}');
    expect(patched).toEqual([]);
  });

  const inView = { id: 'v1', name: 'Big accounts' };
  const viewsApi = () => server.use(http.get('*/views', () => HttpResponse.json({ data: [{ id: 'v1', name: 'Big accounts', filter: {}, sorts: [] }] })));
  afterEach(() => search.delete('view'));

  it('steps through the current view with previous and next', async () => {
    mockApi();
    viewsApi();
    search.set('view', 'v1');
    setRecordNavContext('company', ['rec-1', 'rec-2', 'rec-3'], undefined, inView);
    page();
    await screen.findByRole('heading', { name: 'Acme Ltd' });
    expect(screen.getByTestId('record-position')).toHaveTextContent('2 of 3 in Big accounts');
    await userEvent.click(screen.getByRole('button', { name: 'Next record' }));
    // The view travels in the URL so the next record knows where it came from.
    expect(router.push).toHaveBeenCalledWith('/acme/objects/company/rec-3?view=v1');
    await userEvent.click(screen.getByRole('button', { name: 'Previous record' }));
    expect(router.push).toHaveBeenCalledWith('/acme/objects/company/rec-1?view=v1');
    expect(screen.getByTestId('record-breadcrumb-view')).toHaveTextContent('Big accounts');
  });

  it('reports the view size, not just the loaded page, in the position', async () => {
    mockApi();
    viewsApi();
    search.set('view', 'v1');
    setRecordNavContext('company', ['rec-1', 'rec-2'], 120, inView);
    page();
    await screen.findByRole('heading', { name: 'Acme Ltd' });
    expect(screen.getByTestId('record-position')).toHaveTextContent('2 of 120 in Big accounts');
  });

  it('hides the position label without a view in the URL, but still steps', async () => {
    mockApi();
    setRecordNavContext('company', ['rec-1', 'rec-2', 'rec-3'], undefined, inView);
    page();
    await screen.findByRole('heading', { name: 'Acme Ltd' });
    expect(screen.queryByTestId('record-position')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Next record' }));
    expect(router.push).toHaveBeenCalledWith('/acme/objects/company/rec-3');
  });

  it('steps with the j and k shortcuts', async () => {
    mockApi();
    setRecordNavContext('company', ['rec-1', 'rec-2', 'rec-3']);
    renderS4(<PageChromeProvider><ShortcutHost /><ActionsTarget /><RecordPage object="company" id="rec-2" /></PageChromeProvider>);
    await screen.findByRole('heading', { name: 'Acme Ltd' });
    await userEvent.keyboard('j');
    expect(router.push).toHaveBeenLastCalledWith('/acme/objects/company/rec-3');
    await userEvent.keyboard('k');
    expect(router.push).toHaveBeenLastCalledWith('/acme/objects/company/rec-1');
  });

  it('toggles favourites', async () => {
    mockApi();
    let toggled: unknown = null;
    server.use(http.post('/api/v1/navigation/favourites/toggle', async ({ request }) => { toggled = await request.json(); return HttpResponse.json({ data: { favourite: true } }); }));
    page();
    await userEvent.click(await screen.findByRole('button', { name: 'Record actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Add to favourites' }));
    await waitFor(() => expect(toggled).toEqual({ object: 'company', recordId: 'rec-2', label: 'Acme Ltd' }));
  });
});
