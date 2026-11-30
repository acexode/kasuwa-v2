import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { ListingPage } from '@/features/marketplace/listing-page';
import { MarketplacePage } from '@/features/marketplace/marketplace-page';
import { renderApp, messages } from '@/test/render';
import { server } from '@/test/msw';
import apps from '../../../../messages/en/apps.json';
import marketplace from '../../../../messages/en/marketplace.json';
import { InstalledAppsPage } from './installed-apps-page';
import intg from '../../../../messages/en/intg.json';
import wsettings from '../../../../messages/en/wsettings.json';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, apps, marketplace, intg, wsettings };
const render = (ui: React.ReactElement) => renderApp(ui, { msgs });

const billing = { model: 'free' as const };
const listing = { slug: 'hello-world', name: 'Hello World', description: 'The smallest useful app.', source: 'bundled', version: '1.0.0', author: null, icon: null, category: 'examples', homepage: null, isFeatured: true, billing };

beforeEach(() => {
  server.use(http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })));
});

describe('installed apps', () => {
  it('lists installed apps with status and health', async () => {
    server.use(http.get('/api/v1/apps/installed', () => HttpResponse.json({ data: [
      { id: 'i1', slug: 'hello-world', name: 'Hello World', version: '1.0.0', status: 'installed', error: null, health: { ok: true, checkedAt: '2026-11-27T10:00:00Z' }, installedAt: null, icon: null, permissions: null },
      { id: 'i2', slug: 'broken', name: 'Broken App', version: '0.1.0', status: 'failed', error: 'postInstall hook failed', health: null, installedAt: null, icon: null, permissions: null },
    ] })));
    render(<InstalledAppsPage />);
    expect(await screen.findByText('Hello World')).toBeInTheDocument();
    expect(screen.getByText('Last health check passed')).toBeInTheDocument();
    expect(screen.getByText('Working')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.getByText('postInstall hook failed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings of Hello World' })).toHaveAttribute('href', '/acme/settings/apps/i1');
  });

  it('shows an empty state with a link to the marketplace', async () => {
    server.use(http.get('/api/v1/apps/installed', () => HttpResponse.json({ data: [] })));
    render(<InstalledAppsPage />);
    expect(await screen.findByText('No apps installed')).toBeInTheDocument();
  });
});

describe('marketplace', () => {
  it('shows featured apps and searches', async () => {
    const seen: (string | null)[] = [];
    server.use(http.get('/api/v1/apps/marketplace', ({ request }) => {
      seen.push(new URL(request.url).searchParams.get('q'));
      return HttpResponse.json({ data: [listing] });
    }));
    render(<MarketplacePage />);
    expect(await screen.findByText('Hello World')).toBeInTheDocument();
    expect(screen.getByText('Featured')).toBeInTheDocument();
    expect(screen.getByText('Built in')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Search apps' }), 'hel');
    await waitFor(() => expect(seen).toContain('hel'));
  });

  it('install requires reviewing permissions and required settings, then installs', async () => {
    const installBodies: unknown[] = [];
    server.use(
      http.get('/api/v1/apps/marketplace/hello-world', () => HttpResponse.json({ data: { ...listing, installable: true, permissions: { flags: [], objectAccess: [], broad: [], network: [], secrets: [] }, contents: { objects: ['Greetings'], functions: ['sayHello'], frontComponents: 0, variables: [] } } })),
      http.get('/api/v1/apps/installed', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/apps/preview/hello-world', () => HttpResponse.json({ data: {
        app: { slug: 'hello-world', name: 'Hello World', description: '', version: '1.0.0', billing },
        permissions: { flags: ['WORKFLOWS'], objectAccess: [{ object: 'person', actions: ['read', 'update'] }], broad: ['read all records'], network: ['api.example.com'], secrets: ['API_TOKEN'] },
        variables: [{ key: 'API_TOKEN', description: 'Token', type: 'string', scope: 'workspace', isSecret: true, isRequired: true }],
        diff: { changes: [{ collection: 'objects', label: 'greeting', op: 'create', destructive: false }] }, installedVersion: null,
      } })),
      http.post('/api/v1/apps/installed', async ({ request }) => { installBodies.push(await request.json()); return HttpResponse.json({ data: { id: 'job1', status: 'queued' } }, { status: 202 }); }),
      http.get('/api/v1/apps/jobs/job1', () => HttpResponse.json({ data: { id: 'job1', status: 'succeeded', error: null, kind: 'install' } })),
    );
    render(<ListingPage slug="hello-world" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Install' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('read all records')).toBeInTheDocument();
    expect(within(dialog).getByText('api.example.com')).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: 'Install' });
    expect(confirm).toBeDisabled();

    await userEvent.click(within(dialog).getByRole('checkbox', { name: /reviewed these permissions/ }));
    expect(confirm).toBeDisabled(); // required secret still empty
    await userEvent.type(within(dialog).getByLabelText(/API_TOKEN/), 's3cret');
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await waitFor(() => expect(installBodies).toHaveLength(1));
    expect(installBodies[0]).toMatchObject({ slug: 'hello-world', acceptPermissions: true, variables: { API_TOKEN: 's3cret' } });
  });
});
