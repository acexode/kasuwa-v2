import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { router } from '@/test/navigation-mock';
import { renderApp } from '@/test/render';
import { server } from '@/test/msw';
import { AppShell } from './app-shell';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/gone', useParams: () => ({}) };
});

const me = (memberships: { slug: string; name: string; tstatus: string; purgeAfter?: string }[]) => ({
  user: { id: 'u1', email: 'a@b.test', name: 'A', locale: 'en' },
  memberships: memberships.map((m) => ({ memberId: `m-${m.slug}`, status: 'active', tenant: { id: m.slug, slug: m.slug, name: m.name, status: m.tstatus, purgeAfter: m.purgeAfter ?? null } })),
});
const signedInAs = (body: ReturnType<typeof me>) => server.use(
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 't' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: body })),
);

beforeEach(() => { router.replace.mockClear(); });

describe('opening a deleted workspace', () => {
  it('says so, and offers another workspace instead of an empty setup page', async () => {
    signedInAs(me([{ slug: 'gone', name: 'Gone Co', tstatus: 'deleted' }, { slug: 'live', name: 'Live Co', tstatus: 'active' }]));
    renderApp(<AppShell tenant="gone"><div>page</div></AppShell>);
    expect(await screen.findByRole('heading', { name: 'Gone Co is no longer available' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Live Co' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create workspace' })).toBeInTheDocument();
    expect(screen.queryByText('page')).not.toBeInTheDocument();
  });

  it('offers only to create a workspace when it was the last one', async () => {
    signedInAs(me([{ slug: 'gone', name: 'Gone Co', tstatus: 'deleted' }]));
    renderApp(<AppShell tenant="gone"><div>page</div></AppShell>);
    await screen.findByRole('heading', { name: 'Gone Co is no longer available' });
    expect(screen.queryByRole('button', { name: /^Open / })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create workspace' })).toBeInTheDocument();
  });

  it('lets the owner restore it while the grace period runs', async () => {
    signedInAs(me([{ slug: 'gone', name: 'Gone Co', tstatus: 'deleted', purgeAfter: '2027-01-30T00:00:00.000Z' }]));
    let restored = false;
    server.use(http.post('/api/v1/tenants/gone/restore', () => { restored = true; return new HttpResponse(null, { status: 204 }); }));
    renderApp(<AppShell tenant="gone"><div>page</div></AppShell>);
    expect(await screen.findByText(/kept until/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Restore workspace' }));
    await waitFor(() => expect(restored).toBe(true));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/gone'));
  });

  it('tells a non-owner that only the owner can restore it', async () => {
    signedInAs(me([{ slug: 'gone', name: 'Gone Co', tstatus: 'deleted', purgeAfter: '2027-01-30T00:00:00.000Z' }]));
    server.use(http.post('/api/v1/tenants/gone/restore', () => HttpResponse.json({ title: 'Not Found', status: 404 }, { status: 404 })));
    renderApp(<AppShell tenant="gone"><div>page</div></AppShell>);
    await userEvent.click(await screen.findByRole('button', { name: 'Restore workspace' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only the workspace owner can restore it.');
  });

  it('offers no restore once there is no date to restore by', async () => {
    signedInAs(me([{ slug: 'gone', name: 'Gone Co', tstatus: 'deleted' }]));
    renderApp(<AppShell tenant="gone"><div>page</div></AppShell>);
    await screen.findByRole('heading', { name: 'Gone Co is no longer available' });
    expect(screen.queryByRole('button', { name: 'Restore workspace' })).not.toBeInTheDocument();
  });
});
