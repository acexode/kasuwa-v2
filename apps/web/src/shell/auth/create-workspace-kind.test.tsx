import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { router } from '@/test/navigation-mock';
import { renderApp } from '@/test/render';
import { server } from '@/test/msw';
import { CreateWorkspaceForm } from './forms';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/create-workspace', useParams: () => ({}) };
});

const signedIn = { data: { user: { id: 'u1', email: 'a@b.test', name: 'Ada' }, memberships: [] } };

describe('create workspace sends the business type', () => {
  it('posts the chosen kind so the sidebar starts in that order', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
      http.get('/api/v1/auth/me', () => HttpResponse.json(signedIn)),
      http.post('/api/v1/tenants', async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ data: { id: 't1', slug: 'acme' } }, { status: 201 }); }),
    );
    renderApp(<CreateWorkspaceForm />);
    await userEvent.type(await screen.findByLabelText('Workspace name'), 'Acme Support');
    await userEvent.click(screen.getByRole('radio', { name: /Customer service/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/acme'));
    expect(body).toMatchObject({ name: 'Acme Support', businessKind: 'service' });
  });
});
