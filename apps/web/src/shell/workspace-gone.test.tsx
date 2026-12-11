import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { router } from '@/test/navigation-mock';
import { renderApp } from '@/test/render';
import { server } from '@/test/msw';
import { AppShell } from './app-shell';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/gone', useParams: () => ({}) };
});

const me = (memberships: { slug: string; name: string; tstatus: string }[]) => ({
  user: { id: 'u1', email: 'a@b.test', name: 'A', locale: 'en' },
  memberships: memberships.map((m) => ({ memberId: `m-${m.slug}`, status: 'active', tenant: { id: m.slug, slug: m.slug, name: m.name, status: m.tstatus } })),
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
});
