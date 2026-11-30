import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp } from '../helpers/app';

let app: NestExpressApplication;
let A: ReturnType<typeof api>;
let slug: string;

beforeAll(async () => {
  app = await startApp();
  const t = await signup(app, 'Layouts Co');
  slug = t.slug;
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app.close(); });

describe('Navigation per role (W20-E)', () => {
  it('hides an item for a role or for everyone, only in the member menu', async () => {
    const mk = async (label: string) => (await A.post('/navigation/items', { type: 'LINK', label, scope: 'tenant', target: { url: `/${label}` } })).body.data.id as string;
    const [a, b] = [await mk('alpha'), await mk('beta')];
    const roles = (await A.get('/roles')).body.data as { id: string; label: string }[];
    const admin = roles.find((r) => r.label === 'Admin')!;

    expect((await A.put('/navigation/hidden', { roleId: admin.id, itemIds: [a] })).status).toBe(204);
    const menu = (await A.get('/navigation')).body.data.tenant.map((n: { label: string }) => n.label);
    expect(menu).toContain('beta');
    expect(menu).not.toContain('alpha');

    // The editor still sees everything, plus what is hidden for whom.
    const ed = (await A.get('/navigation/admin')).body.data;
    expect(ed.tenant.map((n: { label: string }) => n.label)).toEqual(expect.arrayContaining(['alpha', 'beta']));
    expect(ed.hidden).toEqual([{ itemId: a, roleId: admin.id }]);

    expect((await A.put('/navigation/hidden', { roleId: null, itemIds: [b] })).status).toBe(204);
    expect((await A.get('/navigation')).body.data.tenant.map((n: { label: string }) => n.label)).not.toContain('beta');

    // Setting a role's list replaces it: the earlier hide for alpha is cleared.
    await A.put('/navigation/hidden', { roleId: admin.id, itemIds: [] });
    expect((await A.get('/navigation')).body.data.tenant.map((n: { label: string }) => n.label)).toContain('alpha');
    expect((await A.get('/navigation/admin')).body.data.hidden).toEqual([{ itemId: b, roleId: null }]);
  });

  it('refuses a role from another workspace and unknown items are ignored', async () => {
    const r = await A.put('/navigation/hidden', { roleId: '00000000-0000-4000-8000-000000000000', itemIds: [] });
    expect(r.status).toBe(404);
    const ok = await A.put('/navigation/hidden', { roleId: null, itemIds: ['00000000-0000-4000-8000-000000000000'] });
    expect(ok.status).toBe(204);
    expect((await A.get('/navigation/admin')).body.data.hidden).toEqual([]);
  });
});

describe('Saved views overview (W20-E)', () => {
  it('lists shared views across objects and only counts personal ones', async () => {
    const objects = (await A.get('/metadata/objects')).body.data as { id: string; apiName: string }[];
    const person = objects.find((o) => o.apiName === 'person')!;
    const company = objects.find((o) => o.apiName === 'company')!;
    const body = (objectId: string, name: string, visibility: string) => ({ objectId, name, type: 'TABLE', visibility, filter: {}, sorts: [], groupBy: [], settings: {}, fields: [] });
    expect((await A.post('/views', body(person.id, 'Shared people', 'SHARED'))).status).toBe(201);
    expect((await A.post('/views', body(company.id, 'My companies', 'PRIVATE'))).status).toBe(201);
    const r = await A.get('/views/overview');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const names = r.body.data.views.map((v: { name: string }) => v.name);
    expect(names).toContain('Shared people');
    expect(names).not.toContain('My companies');
    expect(r.body.data.personalCount).toBeGreaterThanOrEqual(1);
    const shared = r.body.data.views.find((v: { name: string }) => v.name === 'Shared people');
    expect(shared).toMatchObject({ objectApiName: 'person', type: 'TABLE', sharedWith: { roles: [], teams: [], programmes: [] } });
  });
});

describe('Booking questions and portal features (W20-E)', () => {
  const everyDay = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '23:59' }));

  it('asks the page questions, requires the required ones and keeps the answers', async () => {
    const made = await A.post('/booking-pages', {
      slug: 'qa-demo', title: 'QA demo', hostEmail: 'host@example.com', durationMinutes: 30, minNoticeMinutes: 0, timeZone: 'UTC', availability: everyDay,
      questions: [{ id: 'q-vans', label: 'How many vans?', required: true }, { id: 'q-note', label: 'Anything else?', required: false }],
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);

    const list = (await A.get('/booking-pages')).body.data as { slug: string; questions: unknown[]; bookings_this_month: number }[];
    expect(list.find((p) => p.slug === 'qa-demo')).toMatchObject({ bookings_this_month: 0 });

    const pub = await request(app.getHttpServer()).get(`/api/v1/public/booking/${slug}/qa-demo`);
    expect(pub.body.data.questions).toEqual([{ id: 'q-vans', label: 'How many vans?', required: true }, { id: 'q-note', label: 'Anything else?', required: false }]);

    const slots = await request(app.getHttpServer()).get(`/api/v1/public/booking/${slug}/qa-demo/slots`);
    const start = (slots.body.data as { start: string }[])[0]!.start;
    const book = (answers: unknown[]) => request(app.getHttpServer()).post(`/api/v1/public/booking/${slug}/qa-demo/book`).send({ name: 'Ngozi', email: 'ngozi@example.com', startsAt: start, answers });

    expect((await book([])).status).toBeGreaterThanOrEqual(400);
    const ok = await book([{ questionId: 'q-vans', answer: '12' }, { questionId: 'not-asked', answer: 'ignored' }]);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);

    const after = (await A.get('/booking-pages')).body.data as { slug: string; bookings_this_month: number }[];
    expect(after.find((p) => p.slug === 'qa-demo')!.bookings_this_month).toBe(1);
  });

  it('exposes the portal feature switches on the public info', async () => {
    const made = await A.post('/portals', { kind: 'customer', name: 'Help', slug: 'help-w20e' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.data.id as string;
    expect((await request(app.getHttpServer()).get(`/api/v1/portal/public/${slug}/help-w20e`)).body.data.features).toEqual({});
    const upd = await A.patch(`/portals/${id}`, { settings: { features: { tickets: false, help: true } } });
    expect(upd.status, JSON.stringify(upd.body)).toBe(200);
    expect((await request(app.getHttpServer()).get(`/api/v1/portal/public/${slug}/help-w20e`)).body.data.features).toEqual({ tickets: false, help: true });
  });
});

describe('Portal feature switches are enforced by the API (W22-C)', () => {
  it('turned-off tickets, help and community answer 403 to signed-in users', async () => {
    const { makeContact, makePortal, pget, portalUser } = await import('../w48-fixture');
    const t = await signup(app, 'Portal Switch Co');
    const A2 = api(app, t.token, t.slug);
    const portal = await makePortal(app, t, 'customer');
    const c = await makeContact(app, t, 'sw');
    const u = await portalUser(app, t, portal, { email: c.email, personId: c.personId });
    expect((await pget(app, u.token, '/portal/community/categories')).status).toBe(200);
    expect((await pget(app, u.token, '/portal/kb/search?q=reset')).status).toBe(200);
    expect((await A2.patch(`/portals/${portal.portalId}`, { settings: { features: { tickets: false, help: false, community: false } } })).status).toBe(200);
    for (const path of ['/portal/tickets', '/portal/kb/search?q=reset', '/portal/community/categories']) {
      expect((await pget(app, u.token, path)).status, path).toBe(403);
    }
    expect((await pget(app, u.token, '/portal/me')).status).toBe(200);
    const pub = await request(app.getHttpServer()).get(`/api/v1/portal/public/${t.slug}/${portal.slug}/community/categories`);
    expect(pub.status).toBe(403);
  });

  it('publishes the workspace policy links (Settings > Legal) on the portal sign-in info', async () => {
    const t = await signup(app, 'Legal Links Co');
    const A2 = api(app, t.token, t.slug);
    const made = await A2.post('/portals', { kind: 'customer', name: 'Help', slug: 'help-legal' });
    expect(made.status).toBe(201);
    const url = `/api/v1/portal/public/${t.slug}/help-legal`;
    expect((await request(app.getHttpServer()).get(url)).body.data.legal).toEqual({ privacyPolicyUrl: null, termsUrl: null });
    const put = await A2.put('/workspace/legal', { privacyPolicyUrl: 'https://example.com/privacy', termsUrl: 'https://example.com/terms' });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect((await request(app.getHttpServer()).get(url)).body.data.legal).toEqual({ privacyPolicyUrl: 'https://example.com/privacy', termsUrl: 'https://example.com/terms' });
  });
});
