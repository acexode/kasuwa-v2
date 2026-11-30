import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, row } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { PortalAuthService } from '../src/modules/portal/portal-auth.service';
import { PortalCustomerService } from '../src/modules/portal/portal-customer.service';
import { BpoPortalService } from '../src/modules/portal/bpo.service';
import { PortalService } from '../src/modules/portal/portal.service';
import type { BpoPortalPort, PortalScope, PortalTicketDetail, ServicePortalPort } from '../src/modules/portal/ports';
import { addMember, addProgramme, api, signup, startApp, type TestTenant } from './helpers/app';
import { lastMail, makeContact, makePortal, pget, portalUser, ppost, PW, tokenFromMail } from './w48-fixture';

type Internals = { port?: unknown; sso?: unknown; dns?: unknown };
const internals = (o: object): Internals => o as unknown as Internals;

type T = PortalTicketDetail & { tenantId: string };
const tickets: T[] = [];
/** A port that honours the scope (what the real one must do). */
const scopedPort: ServicePortalPort = {
  async listTickets(s: PortalScope) { return { items: tickets.filter((t) => t.tenantId === s.tenantId && (s.level === 'account' ? t.accountId === s.accountId : t.contactId === s.contactId)), nextCursor: null }; },
  async getTicket(s, id) { return tickets.find((t) => t.id === id && t.tenantId === s.tenantId && (s.level === 'account' ? t.accountId === s.accountId : t.contactId === s.contactId)) ?? null; },
  async createTicket(s, input) {
    const t: T = { id: crypto.randomUUID(), tenantId: s.tenantId, number: `T-${tickets.length + 1}`, subject: input.subject, status: 'new', priority: null, accountId: s.accountId, contactId: s.contactId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), description: input.description, messages: [], csatSubmitted: false };
    tickets.push(t);
    return t;
  },
  async replyToTicket(s, id, input) {
    const t = tickets.find((x) => x.id === id && x.accountId === s.accountId);
    if (!t) return null;
    const m = { id: crypto.randomUUID(), author: 'customer', fromCustomer: true, body: input.body, createdAt: new Date().toISOString(), attachments: [] };
    t.messages.push(m);
    return m;
  },
  async submitCsat(_s, id) { const t = tickets.find((x) => x.id === id); if (t) t.csatSubmitted = true; return !!t; },
  async searchKb(_t, i) { return [{ id: 'a1', slug: 'reset-password', title: `Result for ${i.query}`, excerpt: 'x', locale: i.locale, categoryName: null }]; },
  async getArticle(_t, id) { return id === 'reset-password' ? { id: 'a1', slug: id, title: 'Reset', excerpt: '', locale: 'en', categoryName: null, body: 'Do this', updatedAt: new Date().toISOString() } : null; },
  async answerBot() { return { answer: 'Try resetting.', citations: [{ articleId: 'a1', title: 'Reset', slug: 'reset-password' }] }; },
};
/** A buggy port that ignores the scope entirely: the portal layer must still filter. */
const leakyPort: ServicePortalPort = {
  ...scopedPort,
  async listTickets() { return { items: tickets, nextCursor: null }; },
  async getTicket(_s, id) { return tickets.find((t) => t.id === id) ?? null; },
};

let app: NestExpressApplication;
let admin: TestTenant;
let A: ReturnType<typeof api>;
let dbs: DbService;
const http = () => request(app.getHttpServer());

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  admin = await signup(app);
  A = api(app, admin.token, admin.slug);
});
afterAll(async () => {
  await app.close();
});

describe('portal admin', () => {
  it('creates a portal with built-in roles, validates branding, rejects duplicate slugs and non-members', async () => {
    const p = await A.post('/portals', { kind: 'customer', name: 'Help', slug: 'help-centre' });
    expect(p.status).toBe(201);
    const roles = await A.get(`/portals/${p.body.data.id}/roles`);
    expect(roles.body.data.map((r: { key: string }) => r.key).sort()).toEqual(['customer_admin', 'customer_user']);
    expect((await A.post('/portals', { kind: 'customer', name: 'Dup', slug: 'help-centre' })).status).toBe(409);
    const bad = await A.post('/portals', { kind: 'customer', name: 'X', slug: 'bad-brand', branding: { accent: '#ff0000' } });
    expect(bad.status).toBe(400);
    const ok = await A.post('/portals', { kind: 'partner', name: 'Y', slug: 'good-brand', branding: { accent: 'green', logoUrl: 'https://cdn.example.com/l.png', title: 'Partners' } });
    expect(ok.status).toBe(201);
    const member = await addMember(app, admin, { role: 'Member', programmeIds: [admin.programmeId] });
    expect((await api(app, member.token, admin.slug).get('/portals')).status).toBe(403);
  });

  it('custom roles may only hold permissions of the portal kind; built-in roles are immutable', async () => {
    const p = await makePortal(app, admin, 'customer');
    const bad = await A.post(`/portals/${p.portalId}/roles`, { key: 'sneaky', label: 'Sneaky', permissions: ['bpo.recordings'] });
    expect(bad.status).toBe(422);
    expect((await A.post(`/portals/${p.portalId}/roles`, { key: 'readonly', label: 'Read only', permissions: ['tickets.read', 'kb.read'] })).status).toBe(201);
    expect((await A.post(`/portals/${p.portalId}/roles`, { key: 'customer_user', label: 'x', permissions: [] })).status).toBe(409);
    expect((await A.raw('delete', `/portals/${p.portalId}/roles/customer_admin`)).status).toBe(409);
  });

  it('custom domain: TXT verification publishes the route', async () => {
    const host = `corp-${Date.now()}.example.com`;
    const p = await makePortal(app, admin, 'customer');
    const set = await A.raw('put', `/portals/${p.portalId}/domain`).send({ host: `Support.${host}` });
    expect(set.status).toBe(200);
    expect(set.body.data.customDomain).toBe(`support.${host}`);
    expect(set.body.data.domainVerification.recordType).toBe('TXT');
    internals(app.get(PortalService)).dns = async () => [];
    expect((await A.post(`/portals/${p.portalId}/domain/verify`)).status).toBe(422);
    expect((await http().get('/api/v1/portal/public/resolve').query({ host: `support.${host}` })).status).toBe(404);
    internals(app.get(PortalService)).dns = async () => [set.body.data.domainVerification.recordValue];
    expect((await A.post(`/portals/${p.portalId}/domain/verify`)).body.data.domainStatus).toBe('verified');
    const r = await http().get('/api/v1/portal/public/resolve').query({ host: `support.${host}` });
    expect(r.body.data).toEqual({ tenantSlug: admin.slug, portalSlug: p.slug });
  });
});

describe('portal auth', () => {
  it('invite -> accept -> sign in; links are single use; sessions can be revoked', async () => {
    const portal = await makePortal(app, admin, 'customer');
    const c = await makeContact(app, admin, 'ada');
    const inv = await A.post(`/portals/${portal.portalId}/users`, { email: c.email, personId: c.personId });
    expect(inv.status).toBe(201);
    expect(inv.body.data.companyId).toBe(c.companyId);
    expect(inv.body.data.status).toBe('invited');
    const token = tokenFromMail(c.email);
    const base = `/api/v1/portal/public/${admin.slug}/${portal.slug}`;
    expect((await http().post(`${base}/login`).send({ email: c.email, password: PW })).status).toBe(401);
    expect((await http().post(`${base}/accept`).send({ token, password: 'short' })).status).toBe(400);
    const acc = await http().post(`${base}/accept`).send({ token, password: PW, name: 'Ada' });
    expect(acc.status).toBe(201);
    expect(acc.body.data.accessToken).toMatch(/^kpt_/);
    expect((await http().post(`${base}/accept`).send({ token, password: PW })).status).toBe(410);
    const login = await http().post(`${base}/login`).send({ email: c.email, password: PW });
    expect(login.status).toBe(200);
    const me = await pget(app, login.body.data.accessToken, '/portal/me');
    expect(me.body.data).toMatchObject({ email: c.email, kind: 'customer', role: 'customer_user', accountId: c.companyId });
    expect(me.body.data.permissions).toContain('tickets.create');
    expect((await ppost(app, login.body.data.accessToken, '/portal/logout')).status).toBe(204);
    expect((await pget(app, login.body.data.accessToken, '/portal/me')).status).toBe(401);
    // disabling a user revokes live sessions
    const again = await http().post(`${base}/login`).send({ email: c.email, password: PW });
    await A.patch(`/portals/${portal.portalId}/users/${inv.body.data.id}`, { status: 'disabled' });
    expect((await pget(app, again.body.data.accessToken, '/portal/me')).status).toBe(401);
  });

  it('locks the account after repeated failures and answers unknown emails like wrong passwords', async () => {
    const portal = await makePortal(app, admin, 'customer');
    const c = await makeContact(app, admin, 'bob');
    await portalUser(app, admin, portal, { email: c.email, personId: c.personId });
    const base = `/api/v1/portal/public/${admin.slug}/${portal.slug}`;
    const unknown = await http().post(`${base}/login`).send({ email: 'nobody@x.test', password: 'whatever-123' });
    const wrong = await http().post(`${base}/login`).send({ email: c.email, password: 'whatever-123' });
    expect(unknown.status).toBe(401);
    expect(wrong.body.detail).toBe(unknown.body.detail);
    for (let i = 0; i < 4; i++) await http().post(`${base}/login`).send({ email: c.email, password: 'whatever-123' });
    expect((await http().post(`${base}/login`).send({ email: c.email, password: PW })).status).toBe(429);
  });

  it('email OTP sign-in, OTP as second factor, and password reset', async () => {
    const portal = await makePortal(app, admin, 'customer');
    const c = await makeContact(app, admin, 'cleo');
    await portalUser(app, admin, portal, { email: c.email, personId: c.personId });
    const base = `/api/v1/portal/public/${admin.slug}/${portal.slug}`;
    expect((await http().post(`${base}/otp/request`).send({ email: c.email })).status).toBe(202);
    expect((await http().post(`${base}/otp/request`).send({ email: 'ghost@x.test' })).status).toBe(202);
    const code = /(\d{6})/.exec(lastMail(c.email)!.text)![1]!;
    expect((await http().post(`${base}/otp/verify`).send({ email: c.email, code: code === '000000' ? '111111' : '000000' })).status).toBe(401);
    const ok = await http().post(`${base}/otp/verify`).send({ email: c.email, code });
    expect(ok.status).toBe(200);
    expect((await http().post(`${base}/otp/verify`).send({ email: c.email, code })).status).toBe(401); // single use

    await A.patch(`/portals/${portal.portalId}`, { authSettings: { otpAfterPassword: true } });
    const step1 = await http().post(`${base}/login`).send({ email: c.email, password: PW });
    expect(step1.body.data.status).toBe('otp_required');
    expect(step1.body.data.accessToken).toBeUndefined();
    const code2 = /(\d{6})/.exec(lastMail(c.email)!.text)![1]!;
    expect((await http().post(`${base}/otp/verify`).send({ email: c.email, code: code2 })).status).toBe(200);

    await http().post(`${base}/password/forgot`).send({ email: c.email });
    const reset = tokenFromMail(c.email);
    expect((await http().post(`${base}/accept`).send({ token: reset, password: 'a-brand-new-password' })).status).toBe(201);
    expect((await http().post(`${base}/login`).send({ email: c.email, password: PW })).status).toBe(401);
  });

  it('SSO exchange needs the portal to opt in and a verified token for an existing user', async () => {
    const portal = await makePortal(app, admin, 'customer', { authSettings: { sso: { issuer: 'https://idp.test', jwksUri: 'https://idp.test/jwks', audience: 'kasuwa' } } });
    const c = await makeContact(app, admin, 'dan');
    await portalUser(app, admin, portal, { email: c.email, personId: c.personId });
    const base = `/api/v1/portal/public/${admin.slug}/${portal.slug}`;
    internals(app.get(PortalAuthService)).sso = async (t: string) => (t.startsWith('good') ? { email: c.email } : t.startsWith('stranger') ? { email: 'stranger@x.test' } : null);
    const pad = '.'.padEnd(30, 'x');
    expect((await http().post(`${base}/sso`).send({ idToken: `bad${pad}` })).status).toBe(401);
    expect((await http().post(`${base}/sso`).send({ idToken: `stranger${pad}` })).status).toBe(401);
    expect((await http().post(`${base}/sso`).send({ idToken: `good${pad}` })).status).toBe(200);
    const plain = await makePortal(app, admin, 'customer');
    expect((await http().post(`/api/v1/portal/public/${admin.slug}/${plain.slug}/sso`).send({ idToken: `good${pad}` })).status).toBe(403);
  });

  it('portal tokens never work on member APIs and member tokens never work on portal APIs', async () => {
    const portal = await makePortal(app, admin, 'customer');
    const c = await makeContact(app, admin, 'eve');
    const u = await portalUser(app, admin, portal, { email: c.email, personId: c.personId });
    for (const path of ['/records/company', '/records/person', '/metadata/objects', '/portals', '/auth/me', '/workflows', '/notifications']) {
      const res = await request(app.getHttpServer()).get(`/api/v1${path}`).set('Authorization', `Bearer ${u.token}`).set('X-Kasuwa-Tenant', admin.slug);
      expect(res.status, path).toBe(401);
    }
    expect((await request(app.getHttpServer()).post('/api/v1/records/company').set('Authorization', `Bearer ${u.token}`).set('X-Kasuwa-Tenant', admin.slug).send({ name: 'x' })).status).toBe(401);
    expect((await pget(app, admin.token, '/portal/me')).status).toBe(401);
    expect((await pget(app, admin.token, '/portal/tickets')).status).toBe(401);
    // a forged token naming another tenant is just as dead
    expect((await pget(app, `kpt_${'0'.repeat(32)}_${'a'.repeat(43)}`, '/portal/me')).status).toBe(401);
  });

  it('a user of a disabled portal is signed out', async () => {
    const portal = await makePortal(app, admin, 'customer');
    const c = await makeContact(app, admin, 'fay');
    const u = await portalUser(app, admin, portal, { email: c.email, personId: c.personId });
    expect((await pget(app, u.token, '/portal/me')).status).toBe(200);
    await A.patch(`/portals/${portal.portalId}`, { status: 'disabled' });
    expect((await pget(app, u.token, '/portal/me')).status).toBe(401);
    expect((await http().get(`/api/v1/portal/public/${admin.slug}/${portal.slug}`)).status).toBe(404);
  });

  it('invitation validation: customer users need a contact, partner users a partner, client users programmes', async () => {
    const cust = await makePortal(app, admin, 'customer');
    expect((await A.post(`/portals/${cust.portalId}/users`, { email: 'x@y.test' })).status).toBe(422);
    const part = await makePortal(app, admin, 'partner');
    expect((await A.post(`/portals/${part.portalId}/users`, { email: 'x@y.test' })).status).toBe(422);
    const bpo = await makePortal(app, admin, 'bpo');
    expect((await A.post(`/portals/${bpo.portalId}/users`, { email: 'x@y.test' })).status).toBe(422);
    expect((await A.post(`/portals/${bpo.portalId}/users`, { email: 'x@y.test', programmeIds: ['00000000-0000-4000-8000-000000000001'] })).status).toBe(400);
  });
});

describe('customer portal isolation', () => {
  let acctA: { companyId: string; personId: string; email: string };
  let acctB: { companyId: string; personId: string; email: string };
  let a1: string;
  let a2: string;
  let b1: string;
  let portal: { portalId: string; slug: string };

  beforeAll(async () => {
    portal = await makePortal(app, admin, 'customer');
    acctA = await makeContact(app, admin, 'acme');
    acctB = await makeContact(app, admin, 'globex');
    const colleague = await makeContact(app, admin, 'acme2');
    // the colleague belongs to account A as well
    await dbs.withTenantTx(systemContext(admin.tenantId), (tx) => tx.execute(sql`update person set company_id = ${acctA.companyId} where id = ${colleague.personId}`));
    a1 = (await portalUser(app, admin, portal, { email: acctA.email, personId: acctA.personId, roleKey: 'customer_admin' })).token;
    a2 = (await portalUser(app, admin, portal, { email: colleague.email, personId: colleague.personId })).token;
    b1 = (await portalUser(app, admin, portal, { email: acctB.email, personId: acctB.personId, roleKey: 'customer_admin' })).token;
    internals(app.get(PortalCustomerService)).port = scopedPort;
  });
  afterAll(() => {
    internals(app.get(PortalCustomerService)).port = undefined;
  });

  it('a contact sees their own tickets, an account admin the whole account, and nobody another account', async () => {
    const ta = (await ppost(app, a1, '/portal/tickets', { subject: 'Printer on fire', description: 'help' })).body.data;
    const tb = (await ppost(app, b1, '/portal/tickets', { subject: 'Globex secret', description: 'secret' })).body.data;
    const tc = (await ppost(app, a2, '/portal/tickets', { subject: 'Colleague issue', description: 'x' })).body.data;
    expect(ta.accountId).toBe(acctA.companyId);

    const listA1 = (await pget(app, a1, '/portal/tickets')).body.data.map((t: { id: string }) => t.id);
    expect(listA1.sort()).toEqual([ta.id, tc.id].sort());
    const listA2 = (await pget(app, a2, '/portal/tickets')).body.data.map((t: { id: string }) => t.id);
    expect(listA2).toEqual([tc.id]);
    const listB = (await pget(app, b1, '/portal/tickets')).body.data.map((t: { id: string }) => t.id);
    expect(listB).toEqual([tb.id]);

    expect((await pget(app, a1, `/portal/tickets/${tb.id}`)).status).toBe(404);
    expect((await pget(app, b1, `/portal/tickets/${ta.id}`)).status).toBe(404);
    expect((await pget(app, a2, `/portal/tickets/${ta.id}`)).status).toBe(404); // own contact only
    expect((await ppost(app, a1, `/portal/tickets/${tb.id}/replies`, { body: 'hi' })).status).toBe(404);
    expect((await ppost(app, a1, `/portal/tickets/${tb.id}/csat`, { score: 5 })).status).toBe(404);
    expect((await ppost(app, a1, `/portal/tickets/${ta.id}/replies`, { body: 'thanks' })).status).toBe(201);
    expect((await ppost(app, a1, `/portal/tickets/${ta.id}/csat`, { score: 5 })).status).toBe(201);
  });

  it('a portal layer still filters when the port leaks other accounts', async () => {
    internals(app.get(PortalCustomerService)).port = leakyPort;
    const ids = (await pget(app, b1, '/portal/tickets')).body.data.map((t: { accountId: string }) => t.accountId);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((x: string) => x === acctB.companyId)).toBe(true);
    const foreign = tickets.find((t) => t.accountId === acctA.companyId)!;
    expect((await pget(app, b1, `/portal/tickets/${foreign.id}`)).status).toBe(404);
    expect((await ppost(app, b1, `/portal/tickets/${foreign.id}/replies`, { body: 'x' })).status).toBe(404);
    internals(app.get(PortalCustomerService)).port = scopedPort;
  });

  it('attachments must belong to the uploader', async () => {
    const up = await request(app.getHttpServer()).post('/api/v1/portal/files').set('Authorization', `Bearer ${a1}`).set('Content-Type', 'application/octet-stream').set('X-File-Name', 'note.txt').set('X-File-Type', 'text/plain').send(Buffer.from('hello'));
    expect(up.status).toBe(201);
    const fileId = up.body.data.fileId as string;
    expect((await ppost(app, b1, '/portal/tickets', { subject: 'Steal file', description: 'x', fileIds: [fileId] })).status).toBe(422);
    expect((await ppost(app, a1, '/portal/tickets', { subject: 'With file', description: 'x', fileIds: [fileId] })).status).toBe(201);
  });

  it('public KB, portal KB and answer bot; unbound port shows not available', async () => {
    const pub = await http().get(`/api/v1/portal/public/${admin.slug}/${portal.slug}/kb/search`).query({ q: 'password' });
    expect(pub.status).toBe(200);
    expect(pub.body.data[0].title).toContain('password');
    expect((await pget(app, a1, '/portal/kb/articles/reset-password')).body.data.body).toBe('Do this');
    expect((await pget(app, a1, '/portal/kb/articles/missing')).status).toBe(404);
    expect((await ppost(app, a1, '/portal/answer-bot', { question: 'How do I reset?' })).body.data.citations).toHaveLength(1);
    await A.patch(`/portals/${portal.portalId}`, { settings: { publicKb: false } });
    expect((await http().get(`/api/v1/portal/public/${admin.slug}/${portal.slug}/kb/search`).query({ q: 'password' })).body.meta.available).toBe(false);
    internals(app.get(PortalCustomerService)).port = undefined;
    const list = await pget(app, a1, '/portal/tickets');
    expect(list.body).toMatchObject({ data: [], meta: { available: false } });
    expect((await ppost(app, a1, '/portal/tickets', { subject: 'Nope', description: 'x' })).status).toBe(503);
    expect((await pget(app, a1, '/portal/me')).body.data.capabilities.support).toBe(false);
  });

  it('a partner or client token cannot use the customer area', async () => {
    const part = await makePortal(app, admin, 'partner');
    const pr = await dbs.withTenantTx(systemContext(admin.tenantId), (tx) => row<{ id: string }>(tx, sql`insert into partner (tenant_id, name) values (${admin.tenantId}, 'P') returning id`));
    const c = await makeContact(app, admin, 'gina');
    const u = await portalUser(app, admin, part, { email: c.email, partnerId: pr!.id });
    expect((await pget(app, u.token, '/portal/tickets')).status).toBe(403);
    expect((await pget(app, u.token, '/portal/bpo/programmes')).status).toBe(403);
  });
});

describe('BPO client portal', () => {
  let p1: string;
  let p2: string;
  let other: TestTenant;
  let client: string;
  let portal: { portalId: string; slug: string };

  beforeAll(async () => {
    p1 = admin.programmeId;
    p2 = await addProgramme(app, admin.tenantId, 'Second programme');
    other = await signup(app);
    portal = await makePortal(app, admin, 'bpo');
    const c = await makeContact(app, admin, 'hank');
    client = (await portalUser(app, admin, portal, { email: c.email, roleKey: 'client_executive', programmeIds: [p1] })).token;
  });

  it('lists only granted programmes and refuses the others', async () => {
    const list = await pget(app, client, '/portal/bpo/programmes');
    expect(list.body.data.map((p: { id: string }) => p.id)).toEqual([p1]);
    for (const path of ['dashboard', 'reports', 'tickets', 'scripts', 'recordings', 'qa', 'usage?period=2026-11']) {
      expect((await pget(app, client, `/portal/bpo/programmes/${p2}/${path}`)).status, path).toBe(404);
    }
    expect((await ppost(app, client, `/portal/bpo/programmes/${p2}/scripts/s1/decision`, { decision: 'approved' })).status).toBe(404);
    const foreign = await pget(app, client, `/portal/bpo/programmes/${other.programmeId}/dashboard`);
    expect(foreign.status).toBe(404);
  });

  it('shows "not available" for unbound ports, serves data once bound, and checks programme ownership of every row', async () => {
    const realPort = internals(app.get(BpoPortalService)).port;
    internals(app.get(BpoPortalService)).port = undefined; // the real adapter is bound by default: simulate no provider
    const dash = await pget(app, client, `/portal/bpo/programmes/${p1}/dashboard`);
    expect(dash.status).toBe(200);
    expect(dash.body.meta.available).toBe(false);
    expect((await pget(app, client, `/portal/bpo/programmes/${p1}/recordings`)).body.meta.available).toBe(false);
    expect((await pget(app, client, `/portal/bpo/programmes/${p1}/usage`)).status).toBe(400);

    const decided: unknown[] = [];
    const port: BpoPortalPort = {
      async slaDashboard(_t, pid) { return { programmeId: pid, asOf: new Date().toISOString(), metrics: [{ key: 'asa', label: 'ASA', value: 12, target: 20, unit: 's' }] }; },
      async usageStatement(_t, pid, period) { return { programmeId: pid, period, lines: [], totalMinor: '0', currencyCode: 'NGN' }; },
      async pendingScripts(_t, pid) {
        return [{ id: 's1', name: 'Greeting', version: '3', programmeId: pid, submittedAt: new Date().toISOString(), summary: null }, { id: 's-foreign', name: 'Other', version: '1', programmeId: p2, submittedAt: new Date().toISOString(), summary: null }];
      },
      async scriptDecided(...args) { decided.push(args); },
    };
    internals(app.get(BpoPortalService)).port = port;
    expect((await pget(app, client, `/portal/bpo/programmes/${p1}/dashboard`)).body.data.metrics[0].value).toBe(12);
    expect((await pget(app, client, `/portal/bpo/programmes/${p1}/usage?period=2026-11`)).body.data.period).toBe('2026-11');
    const scripts = (await pget(app, client, `/portal/bpo/programmes/${p1}/scripts`)).body.data;
    expect(scripts.map((s: { id: string }) => s.id)).toEqual(['s1']);
    expect((await ppost(app, client, `/portal/bpo/programmes/${p1}/scripts/s-foreign/decision`, { decision: 'approved' })).status).toBe(404);
    expect((await ppost(app, client, `/portal/bpo/programmes/${p1}/scripts/s1/decision`, { decision: 'rejected' })).status).toBe(422);
    expect((await ppost(app, client, `/portal/bpo/programmes/${p1}/scripts/s1/decision`, { decision: 'approved', comment: 'Looks good' })).status).toBe(201);
    expect((await ppost(app, client, `/portal/bpo/programmes/${p1}/scripts/s1/decision`, { decision: 'approved' })).status).toBe(409);
    expect((await pget(app, client, `/portal/bpo/programmes/${p1}/scripts`)).body.data).toEqual([]);
    expect(decided).toHaveLength(1);
    internals(app.get(BpoPortalService)).port = realPort;
  });

  it('role permissions apply: a viewer cannot open usage or scripts', async () => {
    const c = await makeContact(app, admin, 'ivy');
    const viewer = (await portalUser(app, admin, portal, { email: c.email, roleKey: 'client_viewer', programmeIds: [p1] })).token;
    expect((await pget(app, viewer, `/portal/bpo/programmes/${p1}/dashboard`)).status).toBe(200);
    expect((await pget(app, viewer, `/portal/bpo/programmes/${p1}/usage?period=2026-11`)).status).toBe(403);
    expect((await pget(app, viewer, `/portal/bpo/programmes/${p1}/scripts`)).status).toBe(403);
    expect((await pget(app, viewer, `/portal/bpo/programmes/${p1}/recordings`)).status).toBe(403);
  });

  it('removing a programme grant takes effect on the next request', async () => {
    const c = await makeContact(app, admin, 'jo');
    const u = await portalUser(app, admin, portal, { email: c.email, roleKey: 'client_executive', programmeIds: [p1, p2] });
    expect((await pget(app, u.token, `/portal/bpo/programmes/${p2}/dashboard`)).status).toBe(200);
    expect((await A.patch(`/portals/${portal.portalId}/users/${u.userId}`, { programmeIds: [p1] })).status).toBe(200);
    expect((await pget(app, u.token, `/portal/bpo/programmes/${p2}/dashboard`)).status).toBe(404);
  });
});
