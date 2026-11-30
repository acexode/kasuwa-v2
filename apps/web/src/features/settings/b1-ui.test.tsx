import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { renderApp, messages } from '@/test/render';
import { router } from '@/test/navigation-mock';
import { server } from '@/test/msw';
import { getAccessToken, setAccessToken } from '@/lib/api';
import { startImpersonation, stopImpersonation } from '@/lib/impersonation';
import { AcceptInvite } from '@/shell/auth/accept-invite';
import { ImpersonationBanner } from '@/shell/impersonation-banner';
import { MembersPage } from './members/members-page';
import { FieldPermissionsEditor, type FieldPerm } from './roles/field-permissions';
import { RuleTreeEditor } from './roles/rule-builder';
import { newGroup, newLeaf, toPredicate, type RuleGroup } from './roles/rule-tree';
import { ViewSharingDialog } from './sharing-picker';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});

const meBody = { data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } };

beforeEach(() => {
  router.push.mockClear();
  router.replace.mockClear();
  setAccessToken(null);
  server.use(http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })));
});

describe('row-rule builder', () => {
  function Harness({ seen }: { seen: (g: RuleGroup) => void }) {
    const [root, setRoot] = useState(() => newGroup([newLeaf({ field: 'ownerId', op: 'eq', source: 'ref', value: 'currentMember.id' })]));
    seen(root);
    return <RuleTreeEditor root={root} fields={[{ value: 'ownerId', label: 'Owner' }, { value: 'stage', label: 'Stage' }]} onChange={setRoot} />;
  }

  it('nests groups below groups and edits a literal', async () => {
    let latest: RuleGroup | undefined;
    renderApp(<Harness seen={(g) => { latest = g; }} />);
    expect(screen.getAllByTestId('rule-group')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Add group' }));
    expect(screen.getAllByTestId('rule-group')).toHaveLength(2);
    // Add a group inside the new group (two levels of nesting under the root).
    await userEvent.click(screen.getAllByRole('button', { name: 'Add group' })[1]!);
    expect(screen.getAllByTestId('rule-group')).toHaveLength(3);
    const leaves = screen.getAllByTestId('rule-leaf');
    expect(leaves).toHaveLength(3);
    await userEvent.click(within(leaves[2]!).getByRole('button', { name: 'Remove condition' }));
    expect(screen.getAllByTestId('rule-leaf')).toHaveLength(2);
    expect(latest && toPredicate(latest)).toEqual({ field: 'ownerId', op: 'eq', ref: 'currentMember.id' });
  });

  it('marks a group as negated', async () => {
    let latest: RuleGroup | undefined;
    renderApp(<Harness seen={(g) => { latest = g; }} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Not (invert this group)' }));
    expect(latest && toPredicate(latest)).toEqual({ not: { field: 'ownerId', op: 'eq', ref: 'currentMember.id' } });
  });
});

describe('field permission editor', () => {
  it('cycles read and update per field', async () => {
    const onChange = vi.fn();
    const objects = [{ id: 'o1', apiName: 'person', labelPlural: 'People', fields: [{ id: 'f1', apiName: 'email', label: 'Email' }] }];
    const value: FieldPerm[] = [];
    renderApp(<FieldPermissionsEditor objects={objects} value={value} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Email Update' }));
    expect(onChange).toHaveBeenLastCalledWith([{ fieldId: 'f1', canRead: null, canUpdate: true }]);
  });
});

describe('view sharing dialog', () => {
  it('saves the chosen roles, teams and programmes and reports them', async () => {
    let patched: unknown;
    server.use(
      http.get('/api/v1/roles', () => HttpResponse.json({ data: [{ id: 'r1', label: 'Sales' }] })),
      http.get('/api/v1/teams', () => HttpResponse.json({ data: [{ id: 't1', name: 'Lagos team' }] })),
      http.get('/api/v1/programmes', () => HttpResponse.json({ data: [{ id: 'p1', name: 'Retail' }] })),
      http.patch('/api/v1/views/v1', async ({ request }) => { patched = await request.json(); return HttpResponse.json({ data: {} }); }),
    );
    const onChange = vi.fn();
    const onClose = vi.fn();
    renderApp(<ViewSharingDialog objectId="o1" viewId="v1" value={{ roles: [], teams: [], programmes: [] }} onChange={onChange} onClose={onClose} />);
    expect(await screen.findByText('Everyone in the workspace can see this view.')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Sales' }));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Retail' }));
    expect(screen.getByText(/Only the people below/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(patched).toEqual({ visibility: 'SHARED', sharedWith: { roles: ['r1'], teams: [], programmes: ['p1'] } });
    expect(onChange).toHaveBeenCalledWith({ roles: ['r1'], teams: [], programmes: ['p1'] });
  });
});

describe('impersonation', () => {
  it('swaps tokens, shows the banner and restores the admin session on stop', async () => {
    let started: unknown;
    let deleted = false;
    server.use(
      http.post('/api/v1/impersonation', async ({ request }) => {
        started = await request.json();
        return HttpResponse.json({ data: { id: 'imp1', expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(), accessToken: 'target-jwt', refreshToken: 'x' } });
      }),
      http.delete('/api/v1/impersonation/imp1', () => { deleted = true; return new HttpResponse(null, { status: 204 }); }),
      http.get('/api/v1/auth/me', () => HttpResponse.json(meBody)),
    );
    setAccessToken('admin-jwt');
    const qc = new QueryClient();
    const reload = vi.fn(async () => undefined);
    renderApp(<ImpersonationBanner />);
    expect(screen.queryByRole('alert')).toBeNull();

    await act(() => startImpersonation({ targetMemberId: 'm9', targetName: 'Bola', reason: 'Support ticket 12', minutes: 30 }, qc, reload));
    expect(started).toEqual({ targetMemberId: 'm9', reason: 'Support ticket 12', minutes: 30 });
    expect(getAccessToken()).toBe('target-jwt');
    expect(await screen.findByText(/You are viewing Kasuwa as Bola/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Stop impersonating' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(deleted).toBe(true);
    expect(getAccessToken()).toBe('admin-jwt');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('ends the impersonation instead of refreshing when the target token is rejected', async () => {
    server.use(
      http.post('/api/v1/impersonation', () => HttpResponse.json({ data: { id: 'imp2', expiresAt: new Date(Date.now() + 60_000).toISOString(), accessToken: 'target-jwt' } })),
      http.get('/api/v1/probe', () => new HttpResponse(null, { status: 401 })),
    );
    const { api } = await import('@/lib/api');
    setAccessToken('admin-jwt');
    const qc = new QueryClient();
    await startImpersonation({ targetMemberId: 'm9', targetName: 'Bola', reason: 'Support ticket 12' }, qc, async () => undefined);
    await expect(api.get('/probe')).rejects.toBeTruthy();
    await waitFor(() => expect(getAccessToken()).toBe('admin-jwt'));
    await stopImpersonation(qc, async () => undefined);
  });

  it('starts from the members page after a reason is given', async () => {
    let started: unknown;
    server.use(
      http.get('/api/v1/auth/me', () => HttpResponse.json(meBody)),
      http.get('/api/v1/members/admin', () => HttpResponse.json({ data: [{ id: 'm9', userId: 'u9', email: 'bola@acme.test', name: 'Bola', status: 'active', roleIds: ['r1'], attributes: {} }] })),
      http.get('/api/v1/roles', () => HttpResponse.json({ data: [{ id: 'r1', label: 'Member' }] })),
      http.get('/api/v1/invitations', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/impersonation', async ({ request }) => {
        started = await request.json();
        return HttpResponse.json({ data: { id: 'imp3', expiresAt: new Date(Date.now() + 60_000).toISOString(), accessToken: 'target-jwt' } });
      }),
    );
    renderApp(<MembersPage />);
    await screen.findByText('bola@acme.test');
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Impersonate' }));
    const start = await screen.findByRole('button', { name: 'Start impersonating' });
    expect(start).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Reason/), 'Checking a billing issue');
    await userEvent.click(start);
    await waitFor(() => expect(started).toEqual({ targetMemberId: 'm9', reason: 'Checking a billing issue', minutes: 30 }));
    await stopImpersonation(new QueryClient(), async () => undefined, { remote: false });
  });
});

describe('invitation pages', () => {
  it('sends signed-out visitors to sign-in and back', async () => {
    renderApp(<AcceptInvite kind="invite" token="tok1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(router.push).toHaveBeenCalledWith(`/sign-in?next=${encodeURIComponent('/invite/tok1')}`);
  });

  it.each([
    ['invite', '/api/v1/invitations/accept'],
    ['join', '/api/v1/invitations/accept-public'],
  ] as const)('accepts a %s token for a signed-in user and opens the workspace', async (kind, path) => {
    let body: unknown;
    server.use(
      http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
      http.get('/api/v1/auth/me', () => HttpResponse.json(meBody)),
      http.post(path, async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { tenantId: 't1', memberId: 'm1' } }); }),
    );
    renderApp(<AcceptInvite kind={kind} token="tok2" />, { msgs: messages });
    await userEvent.click(await screen.findByRole('button', { name: 'Join workspace' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/acme'));
    expect(body).toEqual({ token: 'tok2' });
  });

  it('shows the API reason when the invitation is no good', async () => {
    server.use(
      http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
      http.get('/api/v1/auth/me', () => HttpResponse.json(meBody)),
      http.post('/api/v1/invitations/accept', () => HttpResponse.json({ title: 'Gone', status: 410, detail: 'This invitation has expired' }, { status: 410 })),
    );
    renderApp(<AcceptInvite kind="invite" token="old" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Join workspace' }));
    expect(await screen.findByText('This invitation has expired')).toBeInTheDocument();
  });
});
