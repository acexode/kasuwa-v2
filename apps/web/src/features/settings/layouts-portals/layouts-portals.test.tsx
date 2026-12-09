import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { setAccessToken, setTenant } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import portal from '../../../../messages/en/portal.json';
import settingsLayouts from '../../../../messages/en/settingsLayouts.json';
import settingsNav from '../../../../messages/en/settingsNav.json';
import wsettings from '../../../../messages/en/wsettings.json';
import calendar from '../../../../messages/en/calendar.json';
import frLayouts from '../../../../messages/fr/settingsLayouts.json';
import pcmLayouts from '../../../../messages/pcm/settingsLayouts.json';
import { PublicBooking } from '@/features/calendar/public-booking';
import { BookingAdminPage } from '@/features/calendar/booking-admin-page';
import { NavEditorPage } from '@/features/navigation/nav-editor-page';
import { PortalsAdminPage } from '@/features/portal/admin-portals';
import { LayoutSettingsPage } from '../layout/layout-settings-page';
import { summariseFilter, ViewsSettingsPage } from '../layout/views-settings-page';
import '../nav/pages';
import '../workspace-pages';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/settings/navigation', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, portal, settingsLayouts, settingsNav, wsettings, calendar };
const ROLES = [
  { id: 'r-admin', label: 'Admin', flags: [] },
  { id: 'r-rep', label: 'Sales rep', flags: [] },
];
const common = [
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
  http.get('/api/v1/admin/access', () => HttpResponse.json({ data: { isInstanceAdmin: false } })),
  http.get('/api/v1/roles', () => HttpResponse.json({ data: ROLES })),
];
beforeEach(() => setAccessToken(null));
setTenant('acme');

describe('translations', () => {
  const keys = (o: unknown, p = ''): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p]);
  it('has the same keys in en, fr and pcm', () => {
    expect(keys(frLayouts).sort()).toEqual(keys(settingsLayouts).sort());
    expect(keys(pcmLayouts).sort()).toEqual(keys(settingsLayouts).sort());
  });
});

describe('navigation page', () => {
  const item = (id: string, label: string, over: Record<string, unknown> = {}) => ({ id, memberId: null, parentId: null, type: 'OBJECT', label, icon: null, target: {}, position: 1, children: [], ...over });
  const tree = [item('a', 'Accounts'), item('b', 'Tickets'), item('c', 'Price list', { type: 'LINK', target: { url: 'https://sahel.ng/prices' } })];
  const handlers = (hidden: unknown[] = []) => [
    ...common,
    http.get('/api/v1/navigation/admin', () => HttpResponse.json({ data: { tenant: tree, hidden } })),
    http.get('/api/v1/members/admin', () => HttpResponse.json({ data: [{ id: 'm1', userId: 'u1', email: 'a@x.test', name: 'A', status: 'active', roleIds: ['r-rep'], attributes: {} }] })),
  ];

  it('lists the menu with Home fixed, and stages hiding an item for one role until Save', async () => {
    let put: unknown;
    server.use(...handlers(), http.put('/api/v1/navigation/hidden', async ({ request }) => { put = await request.json(); return new HttpResponse(null, { status: 204 }); }), http.get('/api/v1/navigation', () => HttpResponse.json({ data: { tenant: [], personal: [] } })));
    renderApp(<NavEditorPage />, { msgs });
    expect(await screen.findByText('Sidebar for Everyone')).toBeInTheDocument();
    expect(screen.getByText('Fixed')).toBeInTheDocument();
    expect(screen.getByText('Opens sahel.ng/prices')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Sales rep' }));
    expect(screen.getByText('Sidebar for Sales rep')).toBeInTheDocument();
    expect(screen.getByText('1 person', { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    await userEvent.click(screen.getByRole('switch', { name: 'Show Tickets' }));
    const bar = await screen.findByRole('region', { name: 'Unsaved changes' });
    expect(within(bar).getByText('Tickets hidden for Sales rep')).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(put).toEqual({ roleId: 'r-rep', itemIds: ['b'] }));
  });

  it('shows what is hidden for everyone as locked on a role tab and discards staged changes', async () => {
    server.use(...handlers([{ itemId: 'a', roleId: null }]));
    renderApp(<NavEditorPage />, { msgs });
    await userEvent.click(await screen.findByRole('tab', { name: 'Sales rep' }));
    expect(screen.getByText('Hidden for everyone')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Show Accounts' })).toBeDisabled();
    await userEvent.click(screen.getByRole('switch', { name: 'Show Tickets' }));
    await userEvent.click(within(await screen.findByRole('region', { name: 'Unsaved changes' })).getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('reorders with the arrow keys on the grip and saves the new order', async () => {
    let order: unknown;
    server.use(...handlers(), http.put('/api/v1/navigation/order', async ({ request }) => { order = await request.json(); return new HttpResponse(null, { status: 204 }); }), http.get('/api/v1/navigation', () => HttpResponse.json({ data: { tenant: [], personal: [] } })));
    renderApp(<NavEditorPage />, { msgs });
    const grip = await screen.findByRole('button', { name: 'Move Tickets (arrow keys)' });
    grip.focus();
    await userEvent.keyboard('{ArrowUp}');
    await userEvent.click(within(await screen.findByRole('region', { name: 'Unsaved changes' })).getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(order).toEqual({ ids: ['b', 'a', 'c'] }));
  });

  it('offers to start the menu from the objects when it is empty', async () => {
    let seeded = 0;
    server.use(
      ...common,
      http.get('/api/v1/navigation/admin', () => HttpResponse.json({ data: { tenant: seeded ? tree : [], hidden: [] } })),
      http.get('/api/v1/members/admin', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/navigation/seed', () => { seeded += 1; return HttpResponse.json({ data: { created: 3 } }); }),
      http.get('/api/v1/navigation', () => HttpResponse.json({ data: { tenant: [], personal: [] } })),
    );
    renderApp(<NavEditorPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Start from my objects' }));
    await waitFor(() => expect(seeded).toBe(1));
    expect((await screen.findAllByText('Accounts')).length).toBeGreaterThan(0);
  });
});

describe('page layouts page', () => {
  const FIELDS = [
    { id: 'f1', objectId: 'o1', apiName: 'name', label: 'Name', type: 'TEXT', isSystem: false, isCustom: false, isNullable: false, isActive: true, position: 1 },
    { id: 'f2', objectId: 'o1', apiName: 'amount', label: 'Amount', type: 'NUMBER', isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 2 },
    { id: 'f3', objectId: 'o1', apiName: 'competitor', label: 'Competitor', type: 'TEXT', isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 3 },
    { id: 'f4', objectId: 'o1', apiName: 'createdAt', label: 'Created at', type: 'DATE_TIME', isSystem: true, isCustom: false, isNullable: false, isActive: true, position: 4 },
  ];
  const LAYOUT = { id: 'l1', name: 'Sales layout', type: 'RECORD_PAGE', objectId: 'o1', recordTypeId: null, roleIds: ['r-rep'], programmeIds: [], isDefault: false, tabs: [
    { id: 't1', title: 'Home', layoutMode: 'vertical', position: 0, widgets: [{ id: 'w1', type: 'FIELDS', title: 'Details', config: { fields: ['name', 'amount'] }, grid: { x: 0, y: 0, w: 12, h: 6 }, position: 0 }] },
    { id: 't2', title: 'Timeline', layoutMode: 'vertical', position: 1, widgets: [] },
  ] };
  const handlers = () => [
    ...common,
    http.get('/api/v1/metadata/objects', () => HttpResponse.json({ data: [{ id: 'o1', apiName: 'opportunity', labelSingular: 'Deal', labelPlural: 'Deals', isSystem: false, isCustom: false, isActive: true }] })),
    http.get('/api/v1/metadata/objects/o1/fields', () => HttpResponse.json({ data: FIELDS })),
    http.get('/api/v1/layouts', () => HttpResponse.json({ data: [LAYOUT] })),
    http.get('/api/v1/records/opportunity', () => HttpResponse.json({ data: [{ id: 'd1' }] })),
  ];

  it('shows sections and chips, offers unplaced fields and saves an added field', async () => {
    let put: { tabs: { widgets: { config: { fields: string[] } }[] }[] } | undefined;
    server.use(...handlers(), http.put('/api/v1/layouts/l1', async ({ request }) => { put = (await request.json()) as typeof put; return HttpResponse.json({ data: LAYOUT }); }));
    renderApp(<LayoutSettingsPage />, { msgs });
    const section = await screen.findByRole('region', { name: 'Details' });
    expect(within(section).getByText('Name')).toBeInTheDocument();
    expect(within(section).queryByText('Competitor')).toBeNull();
    // System fields are not offered.
    expect(screen.queryByRole('button', { name: 'Add Created at to the layout' })).toBeNull();
    expect(screen.getByRole('link', { name: /Preview with a real deal/ })).toHaveAttribute('href', '/acme/objects/opportunity/d1');
    expect(screen.getByText('Sales rep')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add Competitor to the layout' }));
    const bar = await screen.findByRole('region', { name: 'Unsaved changes' });
    expect(within(await screen.findByRole('region', { name: 'Details' })).getByText('Competitor')).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(put?.tabs[0]?.widgets[0]?.config.fields).toEqual(['name', 'amount', 'competitor']));
  });

  it('removes a role from the layout and previews the phone width', async () => {
    server.use(...handlers());
    renderApp(<LayoutSettingsPage />, { msgs });
    await screen.findByRole('region', { name: 'Details' });
    await userEvent.click(screen.getByRole('button', { name: 'Remove Sales rep' }));
    expect(await screen.findByRole('region', { name: 'Unsaved changes' })).toBeInTheDocument();
    expect(screen.getByText('Everyone uses this layout.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Phone' }));
    expect(screen.getByRole('tab', { name: 'Phone' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('saved views page', () => {
  const VIEWS = [
    { id: 'v1', name: 'Closing this month', type: 'TABLE', objectApiName: 'opportunity', objectLabel: 'Deals', ownerName: 'Ada Lovelace', sharedWith: { roles: ['r-rep'], teams: [], programmes: [] }, filter: { closeDate: { relative: { direction: 'this', unit: 'month' } } }, sorts: [], updatedAt: '2026-11-01T00:00:00Z' },
    { id: 'v2', name: 'Open deals', type: 'KANBAN', objectApiName: 'opportunity', objectLabel: 'Deals', ownerName: null, sharedWith: { roles: [], teams: [], programmes: [] }, filter: { and: [{ stage: { neq: 'WON' } }, { amount: { gt: 5000 } }] }, sorts: [{ field: 'amount', dir: 'desc' }], updatedAt: '2026-11-01T00:00:00Z' },
  ];
  const handlers = () => [...common, http.get('/api/v1/teams', () => HttpResponse.json({ data: [] })), http.get('/api/v1/views/overview', () => HttpResponse.json({ data: { views: VIEWS, personalCount: 4 } }))];

  it('summarises filters in words', () => {
    const t = { everything: 'Everything', relative: (v: string) => `in ${v}`, sorted: (f: string) => `sorted by ${f}` };
    expect(summariseFilter({}, [], t)).toBe('Everything');
    expect(summariseFilter(VIEWS[1]!.filter, VIEWS[1]!.sorts, t)).toBe('Stage is not WON · Amount > 5000 · sorted by Amount');
    expect(summariseFilter(VIEWS[0]!.filter, [], t)).toBe('Close Date in this month');
    expect(summariseFilter({ a: { eq: 1 }, b: { eq: 2 }, c: { eq: 3 }, d: { eq: 4 } }, [], t)).toBe('A is 1 · B is 2 · C is 3 · +1');
  });

  it('lists shared views with who they are shared with, and filters by search and audience', async () => {
    server.use(...handlers());
    renderApp(<ViewsSettingsPage />, { msgs });
    expect(await screen.findByText('Closing this month')).toBeInTheDocument();
    expect(screen.getByText('Sales rep')).toBeInTheDocument();
    expect(screen.getByText('Everyone')).toBeInTheDocument();
    expect(screen.getByText('2 of 2 shared views · 4 personal views aren’t listed')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Find a view' }), 'open');
    expect(screen.queryByText('Closing this month')).toBeNull();
    expect(screen.getByText('Open deals')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 shared views', { exact: false })).toBeInTheDocument();
  });

  it('re-shares a view to roles through PATCH with the whole view kept', async () => {
    let patch: Record<string, unknown> | undefined;
    server.use(
      ...handlers(),
      http.get('/api/v1/views/v2', () => HttpResponse.json({ data: { id: 'v2', name: 'Open deals', type: 'KANBAN', icon: null, visibility: 'SHARED', sharedWith: { roles: [], teams: [], programmes: [] }, filter: VIEWS[1]!.filter, sorts: [], groupBy: [], settings: {} } })),
      http.patch('/api/v1/views/v2', async ({ request }) => { patch = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<ViewsSettingsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Options for Open deals' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const input = await screen.findByLabelText('Name');
    await userEvent.clear(input);
    await userEvent.type(input, 'Pipeline');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patch).toMatchObject({ name: 'Pipeline', type: 'KANBAN', visibility: 'SHARED', sharedWith: { roles: [] } }));
  });
});

describe('portals page', () => {
  const PORTAL = { id: 'p1', kind: 'customer', name: 'Customer portal', slug: 'help', status: 'active', branding: { accent: 'orange', title: 'Help centre' }, customDomain: null, domainStatus: 'none', authSettings: { password: true, emailOtp: true }, settings: { features: { community: false } } };
  const handlers = () => [
    ...common,
    http.get('/api/v1/portals', () => HttpResponse.json({ data: [PORTAL, { ...PORTAL, id: 'p2', kind: 'partner', name: 'Partner portal', slug: 'partners', status: 'disabled', settings: {} }] })),
    http.get('/api/v1/portals/:id/users', () => HttpResponse.json({ data: [{ id: 'pu1', email: 'ngozi@x.test', name: 'Ngozi', status: 'active', roleKey: 'customer', lastLoginAt: null }] })),
    http.get('/api/v1/portals/:id/roles', () => HttpResponse.json({ data: [{ id: 'pr1', key: 'customer', label: 'Customer', permissions: ['tickets.read'], isSystem: true }] })),
    http.get('/api/v1/records/person', () => HttpResponse.json({ data: [] })),
  ];

  it('lists portals with status and counts, and shows only what the portal can do', async () => {
    server.use(...handlers());
    renderApp(<PortalsAdminPage />, { msgs });
    expect(await screen.findByRole('heading', { name: /Customer portal/ })).toBeInTheDocument();
    expect(await screen.findByText('1 customer invited')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Partner portal' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Open and follow tickets' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Join the community' })).not.toBeChecked();
    // Customer-only capabilities are real, opt-in switches, and single sign-on can be set up.
    expect(screen.getByRole('switch', { name: 'See and pay invoices' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'See and pay invoices' })).toBeEnabled();
    expect(screen.queryByText('Not available yet')).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Company SSO/ })).toBeEnabled();
  });

  it('saves the feature switches inside settings and keeps the other settings', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(...handlers(), http.patch('/api/v1/portals/p1', async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ data: PORTAL }); }));
    renderApp(<PortalsAdminPage />, { msgs });
    await userEvent.click(await screen.findByRole('switch', { name: 'Join the community' }));
    await userEvent.click(await screen.findByRole('switch', { name: 'Read help articles' }));
    const bar = await screen.findByRole('region', { name: 'Unsaved changes' });
    await userEvent.click(within(bar).getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(body).toMatchObject({ settings: { features: { tickets: true, help: false, community: true } }, authSettings: { password: true, emailOtp: true } }));
  });

  it('will not let both sign-in methods be switched off', async () => {
    server.use(...handlers());
    renderApp(<PortalsAdminPage />, { msgs });
    await userEvent.click(await screen.findByRole('checkbox', { name: /Email code/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Password/ }));
    expect(await screen.findByText('Keep at least one sign-in method on.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });
});

describe('booking pages page', () => {
  const PAGE = { id: 'b1', slug: 'demo', title: 'Order Hub demo', description: null, duration_minutes: 30, buffer_after_minutes: 10, min_notice_minutes: 240, max_days_ahead: 60, time_zone: 'Africa/Lagos', is_active: true, host_email: 'tunde@sahel.ng', bookings_this_month: 24,
    availability: [{ day: 1, start: '09:00', end: '17:00' }, { day: 5, start: '09:00', end: '12:00' }, { day: 5, start: '13:00', end: '16:00' }], questions: [{ id: 'q1', label: 'How many vans?', required: false }] };
  const handlers = () => [
    ...common,
    http.get('/api/v1/booking-pages', () => HttpResponse.json({ data: [PAGE] })),
    http.get('/api/v1/public/booking/:tenant/:slug/slots', () => HttpResponse.json({ data: [] })),
  ];

  it('shows the page card, the weekly hours and the questions', async () => {
    server.use(...handlers());
    renderApp(<BookingAdminPage />, { msgs });
    expect(await screen.findByRole('heading', { name: 'Order Hub demo' })).toBeInTheDocument();
    expect(screen.getByText('30 min · tunde@sahel.ng')).toBeInTheDocument();
    expect(screen.getByText('24 this month')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Monday' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Saturday' })).not.toBeChecked();
    expect(screen.getAllByText('Unavailable')).toHaveLength(5);
    expect(screen.getByLabelText('Question 1')).toHaveValue('How many vans?');
    expect(screen.getByRole('switch', { name: /Confirm on WhatsApp/ })).toBeEnabled();
  });

  it('saves edited hours and an added question, leaving untouched days as stored', async () => {
    let body: { availability: { day: number; start: string; end: string }[]; questions: { label: string; required: boolean }[]; durationMinutes: number } | undefined;
    server.use(...handlers(), http.patch('/api/v1/booking-pages/b1', async ({ request }) => { body = (await request.json()) as typeof body; return new HttpResponse(null, { status: 204 }); }));
    renderApp(<BookingAdminPage />, { msgs });
    const from = await screen.findByLabelText('Monday from');
    await userEvent.clear(from);
    await userEvent.type(from, '10:00');
    await userEvent.click(screen.getByRole('button', { name: 'Add question' }));
    await userEvent.type(screen.getByLabelText('Question 2'), 'Which depot?');
    await userEvent.click(screen.getByRole('switch', { name: 'Question 2 is required' }));
    const bar = await screen.findByRole('region', { name: 'Unsaved changes' });
    await userEvent.click(within(bar).getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body!.availability).toEqual([{ day: 1, start: '10:00', end: '17:00' }, { day: 5, start: '09:00', end: '12:00' }, { day: 5, start: '13:00', end: '16:00' }]);
    expect(body!.questions.map((q) => [q.label, q.required])).toEqual([['How many vans?', false], ['Which depot?', true]]);
    expect(body!.durationMinutes).toBe(30);
  });

  it('refuses a day that ends before it starts', async () => {
    server.use(...handlers());
    renderApp(<BookingAdminPage />, { msgs });
    const to = await screen.findByLabelText('Monday until');
    await userEvent.clear(to);
    await userEvent.type(to, '08:00');
    expect(await screen.findByText('Each day must end after it starts.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });
});

describe('public booking form', () => {
  it('asks the page questions and holds the button until required ones are answered', async () => {
    const start = new Date(Date.now() + 2 * 86_400_000).toISOString();
    let sent: { answers?: { questionId: string; answer: string }[] } | undefined;
    server.use(
      http.get('/api/v1/public/booking/acme/intro', () => HttpResponse.json({ data: { title: 'Intro call', description: null, durationMinutes: 30, timeZone: 'UTC', questions: [{ id: 'q1', label: 'How many vans?', required: true }] } })),
      http.get('/api/v1/public/booking/acme/intro/slots', () => HttpResponse.json({ data: [{ start, end: start }] })),
      http.post('/api/v1/public/booking/acme/intro/book', async ({ request }) => { sent = (await request.json()) as typeof sent; return HttpResponse.json({ data: { bookingId: 'b' } }, { status: 201 }); }),
    );
    renderApp(<PublicBooking tenant="acme" slug="intro" />, { msgs });
    await screen.findAllByText('Intro call');
    if (!screen.queryByLabelText('Available times')) await userEvent.click(await screen.findByRole('button', { name: String(new Date(start).getDate()) }));
    await userEvent.click(within(screen.getByLabelText('Available times')).getAllByRole('button')[0]!);
    await userEvent.click(await screen.findByRole('button', { name: /Continue with/ }));
    await userEvent.type(screen.getByLabelText('Your name'), 'Grace');
    await userEvent.type(screen.getByLabelText('Your email'), 'g@navy.org');
    const confirm = screen.getByRole('button', { name: 'Confirm booking' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/How many vans/), '12');
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await waitFor(() => expect(sent?.answers).toEqual([{ questionId: 'q1', answer: '12' }]));
  });
});
