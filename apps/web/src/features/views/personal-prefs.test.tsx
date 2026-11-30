import { screen, waitFor } from '@testing-library/react';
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
import { ActionsTarget, PageChromeProvider } from '@/shell/page-chrome';
import { closeSidePanel, getSidePanelStack } from '@/shell/registry/side-panels';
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
const view = { id: 'v1', objectId: 'o', name: 'All companies', type: 'TABLE', icon: null, position: 0, visibility: 'SHARED', ownerMemberId: null, sharedWith: { roles: [], teams: [], programmes: [] }, filter: {}, sorts: [], groupBy: [], settings: {}, isDefault: true, fields: [] } as unknown as ViewDto;
const rows = [{ id: 'r1', name: 'Acme', employees: 10, updatedAt: 'u1' }, { id: 'r2', name: 'Globex', employees: 50, updatedAt: 'u2' }];
const page = (data: unknown[]) => HttpResponse.json({ data, pageInfo: { endCursor: null, hasNextPage: false }, totalCount: data.length });

function mock(records: unknown[] = rows) {
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/tenant', () => HttpResponse.json({ data: { me: { permissionFlags: [] } } })),
    http.get('/api/v1/tenant/object-access', () => HttpResponse.json({ data: { company: { read: true, create: true, update: true, softDelete: true, destroy: true } } })),
    http.get('/api/v1/navigation', () => HttpResponse.json({ data: { tenant: [], personal: [] } })),
    http.get('/api/v1/metadata/objects', () => page([company])),
    http.get('/api/v1/views', () => page([view])),
    http.get('/api/v1/dashboards', () => page([])),
    http.post('/api/v1/records/company/query', () => page(records)),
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

const KEY = 'kasuwa.prefs.v2';
const setPrefs = (p: Record<string, unknown>) => localStorage.setItem(KEY, JSON.stringify(p));
beforeEach(() => { closeSidePanel(); search.delete('deleted'); router.replace.mockClear(); router.push.mockClear(); localStorage.clear(); });
afterEach(() => { closeSidePanel(); vi.restoreAllMocks(); localStorage.clear(); });

describe('personal preferences on record lists', () => {
  it('opens the side panel by default', async () => {
    mock();
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /Acme/ }));
    expect(getSidePanelStack().at(-1)).toMatchObject({ pageId: 'record.preview', props: { object: 'company', id: 'r1' } });
    expect(router.push).not.toHaveBeenCalled();
  });

  it('opens the full page when "Records open in" is Full page', async () => {
    setPrefs({ openRecordsIn: 'page' });
    mock();
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /Acme/ }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/acme\/objects\/company\/r1/)));
    expect(getSidePanelStack()).toHaveLength(0);
  });

  it('shows the record beside the list when "Records open in" is Split view', async () => {
    setPrefs({ openRecordsIn: 'split' });
    mock();
    server.use(http.get('/api/v1/records/company/r1', () => HttpResponse.json({ data: { id: 'r1', name: 'Acme' } })));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /Acme/ }));
    expect(await screen.findByRole('complementary', { name: 'Record preview' })).toBeInTheDocument();
    expect(getSidePanelStack()).toHaveLength(0);
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Globex/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(screen.queryByRole('complementary', { name: 'Record preview' })).not.toBeInTheDocument();
  });

  it('opens the full page in a new tab on Ctrl-click, instead of the chosen layout', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    mock();
    renderPage();
    const title = await screen.findByRole('button', { name: /Acme/ });
    const user = userEvent.setup();
    await user.keyboard('{Control>}');
    await user.click(title);
    await user.keyboard('{/Control}');
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^\/acme\/objects\/company\/r1/), '_blank', 'noopener');
    expect(getSidePanelStack()).toHaveLength(0);
  });

  it('ignores Ctrl-click for new tabs when the switch is off', async () => {
    setPrefs({ newTabOnModClick: false });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    mock();
    renderPage();
    const title = await screen.findByRole('button', { name: /Acme/ });
    const user = userEvent.setup();
    await user.keyboard('{Control>}');
    await user.click(title);
    await user.keyboard('{/Control}');
    expect(open).not.toHaveBeenCalled();
    expect(getSidePanelStack().at(-1)).toMatchObject({ pageId: 'record.preview' });
  });

  it('pages the table by the "Rows per page" preference', async () => {
    setPrefs({ rowsPerPage: 25 });
    mock(Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, name: `Row ${i}`, employees: i, updatedAt: 'u' })));
    renderPage();
    await screen.findByRole('button', { name: /Row 0/ });
    expect(screen.getByTestId('row-count')).toHaveTextContent('Showing 1–25 of 30');
  });
});
