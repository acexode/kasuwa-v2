import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderS4 } from '@/features/record-page/test-utils';
import { NotificationBell, withTenant } from '@/features/notifications/notification-bell';
import { effective, typeKey } from '@/features/notifications/preferences-page';
import { urlBase64ToBytes } from '@/features/notifications/push';
import { server } from '@/test/msw';
import { router } from '@/test/navigation-mock';
import { hrefFor, projectNav, type ApiNavNode } from './nav-model';
import { toRegistryCommand } from './use-command-sync';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const node = (over: Partial<ApiNavNode> & Pick<ApiNavNode, 'id' | 'type'>): ApiNavNode =>
  ({ memberId: null, parentId: null, label: over.id, icon: null, target: {}, position: 0, children: [], ...over });

describe('nav projection', () => {
  it('maps targets to hrefs', () => {
    expect(hrefFor({ type: 'OBJECT', target: { objectApiName: 'company' } }, 'acme')).toBe('/acme/objects/company');
    expect(hrefFor({ type: 'RECORD', target: { object: 'person', recordId: 'p1' } }, 'acme')).toBe('/acme/objects/person/p1');
    expect(hrefFor({ type: 'LINK', target: { url: '/tasks' } }, 'acme')).toBe('/acme/tasks');
    expect(hrefFor({ type: 'LINK', target: { url: 'https://x.test' } }, 'acme')).toBe('https://x.test');
    expect(hrefFor({ type: 'FOLDER', target: {} }, 'acme')).toBeNull();
  });

  it('turns folders into sections, leaves into the default section and personal items into favourites', () => {
    const tenant = [
      node({ id: 'o1', type: 'OBJECT', target: { objectApiName: 'company' } }),
      node({ id: 'f1', type: 'FOLDER', label: 'Sales', children: [node({ id: 'l1', type: 'LINK', target: { url: '/tasks' } }), node({ id: 'bad', type: 'VIEW' })] }),
    ];
    const personal = [node({ id: 'r1', type: 'RECORD', target: { object: 'company', recordId: 'c1' }, memberId: 'm' })];
    const { sections, items } = projectNav(tenant, personal);
    expect(sections.map((s) => s.id)).toEqual(['nav-section.f1', 'favourites']);
    expect(items.map((i) => [i.id, i.section])).toEqual([['nav.o1', 'objects'], ['nav.l1', 'nav-section.f1'], ['nav.r1', 'favourites']]);
    expect(items[0]!.href('acme')).toBe('/acme/objects/company');
  });
});

describe('tenant commands', () => {
  it('maps availability to scopes and runs the configured action', () => {
    const push = vi.fn();
    const close = vi.fn();
    const link = toRegistryCommand({ id: '1', label: 'Docs', actionType: 'OPEN_LINK', actionConfig: { url: '/tasks' }, availability: 'GLOBAL', isActive: true }, 'acme');
    expect(link.scope).toBe('global');
    link.run({ push, close } as never);
    expect(push).toHaveBeenCalledWith('/acme/tasks');
    expect(toRegistryCommand({ id: '2', label: 'x', actionType: 'RUN_WORKFLOW', actionConfig: {}, availability: 'SELECTION', isActive: true }, 'acme').scope).toBe('selection');
    expect(toRegistryCommand({ id: '3', label: 'x', actionType: 'RUN_WORKFLOW', actionConfig: {}, availability: 'SINGLE_RECORD', isActive: true }, 'acme').scope).toBe('record');
  });
});

describe('notification helpers', () => {
  it('resolves effective preferences and keys', () => {
    const prefs = [{ type: '*', channel: 'in_app' as const, enabled: false }, { type: 'mention', channel: 'in_app' as const, enabled: true }];
    expect(effective(prefs, 'mention', 'in_app')).toBe(true);
    expect(effective(prefs, 'other', 'in_app')).toBe(false);
    expect(effective(prefs, 'other', 'email')).toBe(false);
    expect(effective([], 'other', 'web_push')).toBe(true);
    expect(typeKey('task.assigned')).toBe('task_assigned');
    expect(withTenant('/objects/company/1', 'acme')).toBe('/acme/objects/company/1');
    expect(withTenant('/acme/tasks', 'acme')).toBe('/acme/tasks');
    expect(Array.from(urlBase64ToBytes('AQID'))).toEqual([1, 2, 3]);
  });
});

describe('NotificationBell', () => {
  const items = [
    { id: 'n1', type: 'mention', title: 'You were mentioned', body: 'Call', link: '/objects/company/c1', readAt: null, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'n2', type: 'task.reminder', title: 'Task reminder', body: '', link: null, readAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z' },
  ];

  it('shows the unread count, opens a notification and marks it read', async () => {
    const read: unknown[] = [];
    server.use(
      http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
      http.get('/api/v1/notifications', () => HttpResponse.json({ data: items, unreadCount: 1 })),
      http.get('/api/v1/notifications/unread-count', () => HttpResponse.json({ data: { count: 1 } })),
      http.post('/api/v1/notifications/read', async ({ request }) => { read.push(await request.json()); return HttpResponse.json({ data: { updated: 1 } }); }),
    );
    renderS4(<NotificationBell />);
    const bell = await screen.findByRole('button', { name: 'Notifications, 1 unread' });
    await userEvent.click(bell);
    await userEvent.click(await screen.findByRole('button', { name: /You were mentioned/ }));
    await waitFor(() => expect(read).toEqual([{ ids: ['n1'] }]));
    expect(router.push).toHaveBeenCalledWith('/acme/objects/company/c1');
  });

  it('marks everything read', async () => {
    let all = 0;
    server.use(
      http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
      http.get('/api/v1/notifications', () => HttpResponse.json({ data: items, unreadCount: 1 })),
      http.get('/api/v1/notifications/unread-count', () => HttpResponse.json({ data: { count: 1 } })),
      http.post('/api/v1/notifications/read-all', () => { all++; return HttpResponse.json({ data: { updated: 1 } }); }),
    );
    renderS4(<NotificationBell />);
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(all).toBe(1));
  });
});

describe('custom RUN_WORKFLOW / CREATE_RECORD commands', () => {
  it('opens the create form panel for CREATE_RECORD', async () => {
    const { getSidePanelStack, closeSidePanel } = await import('@/shell/registry/side-panels');
    const c = toRegistryCommand({ id: '4', label: 'New', actionType: 'CREATE_RECORD', actionConfig: { object: 'person', defaults: { city: 'Kano' } }, availability: 'GLOBAL', isActive: true }, 'acme');
    c.run({ push: vi.fn(), close: vi.fn() } as never);
    expect(getSidePanelStack().at(-1)).toMatchObject({ pageId: 'actions.create', props: { object: 'person', defaults: { city: 'Kano' } } });
    closeSidePanel();
  });

  it('posts the selected record ids to the manual-trigger endpoint', async () => {
    const { setCommandTarget } = await import('@/features/actions/command-target');
    const { runWorkflowCommand } = await import('./use-command-sync');
    let body: unknown;
    server.use(http.post('/api/v1/workflows/w1/trigger', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: [{}, {}] }); }));
    setCommandTarget('selection', { object: 'person', ids: ['a', 'b'] });
    const msg = vi.fn((n: number) => `started ${n}`);
    await runWorkflowCommand('w1', 'SELECTION', msg);
    expect(body).toEqual({ recordIds: ['a', 'b'], object: 'person' });
    expect(msg).toHaveBeenCalledWith(2);
    setCommandTarget('selection', null);
  });
});
