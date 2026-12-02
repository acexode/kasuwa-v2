import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, row } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { BookingService } from '../src/modules/calendar/booking.service';
import { OptinService } from '../src/modules/compliance/optin.service';
import { PortalAuthService } from '../src/modules/portal/portal-auth.service';
import { api, signup, startApp, type TestTenant } from './helpers/app';
import { makeContact, makePortal, pget, portalUser, ppatch, ppost } from './w48-fixture';

type Internals = { oidc?: unknown; messenger?: unknown };
const internals = (o: object): Internals => o as unknown as Internals;

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let dbs: DbService;
const http = () => request(app.getHttpServer());
const sys = () => systemContext(t.tenantId);

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  t = await signup(app);
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

describe('portal single sign-on (OpenID Connect redirect flow)', () => {
  it('keeps the secret server-side, binds the state, and signs in only an invited user', async () => {
    const c = await makeContact(app, t, 'sso');
    const portal = await makePortal(app, t, 'customer', { authSettings: { sso: { issuer: 'https://idp.test', clientId: 'cid', clientSecret: 'super-secret-value', label: 'Acme ID' } } });
    const shown = await A.get(`/portals/${portal.portalId}`);
    expect(shown.body.data.authSettings.sso).toMatchObject({ issuer: 'https://idp.test', clientId: 'cid', clientSecretSet: true });
    expect(JSON.stringify(shown.body)).not.toContain('super-secret');
    const stored = await dbs.withTenantTx(sys(), (tx) => row<{ a: string }>(tx, sql`select auth_settings::text as a from portal where id = ${portal.portalId}`));
    expect(stored!.a).not.toContain('super-secret');
    expect((await http().get(`/api/v1/portal/public/${t.slug}/${portal.slug}`)).body.data.signIn).toMatchObject({ sso: true, ssoLabel: 'Acme ID' });

    await portalUser(app, t, portal, { email: c.email, personId: c.personId });
    const meta = { issuer: 'https://idp.test', authorization_endpoint: 'https://idp.test/authorize', token_endpoint: 'https://idp.test/token', jwks_uri: 'https://idp.test/jwks' };
    let secretSeen = '';
    internals(app.get(PortalAuthService)).oidc = {
      discover: async () => meta,
      exchange: async (i: { clientSecret: string; code: string; nonce: string }) => {
        secretSeen = i.clientSecret;
        return i.code === 'stranger' ? { email: 'stranger@x.test', emailVerified: true, name: null } : i.code === 'unverified' ? { email: c.email, emailVerified: false, name: null } : { email: c.email, emailVerified: true, name: null };
      },
    };
    const base = `/api/v1/portal/public/${t.slug}/${portal.slug}/sso`;
    const start = await http().post(`${base}/start`).send({});
    expect(start.status).toBe(200);
    const url = new URL(start.body.data.url);
    expect(url.origin + url.pathname).toBe('https://idp.test/authorize');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('client_id')).toBe('cid');
    const state = start.body.data.state as string;

    expect((await http().post(`${base}/callback`).send({ code: 'good', state: `${state.slice(0, 30)}${state[30] === 'A' ? 'B' : 'A'}${state.slice(31)}` })).status).toBe(401);
    expect((await http().post(`${base}/callback`).send({ code: 'stranger', state })).status).toBe(401);
    expect((await http().post(`${base}/callback`).send({ code: 'unverified', state })).status).toBe(401);
    const ok = await http().post(`${base}/callback`).send({ code: 'good', state });
    expect(ok.status).toBe(200);
    expect(secretSeen).toBe('super-secret-value');
    expect((await pget(app, ok.body.data.accessToken, '/portal/me')).status).toBe(200);
    // A state sealed for one portal is useless on another.
    const other = await makePortal(app, t, 'customer', { authSettings: { sso: { issuer: 'https://idp.test', clientId: 'cid', clientSecret: 'x-secret-value' } } });
    expect((await http().post(`/api/v1/portal/public/${t.slug}/${other.slug}/sso/callback`).send({ code: 'good', state })).status).toBe(401);
    // Editing other settings keeps the stored secret.
    await A.raw('patch', `/portals/${portal.portalId}`).send({ authSettings: { password: true } });
    expect((await A.get(`/portals/${portal.portalId}`)).body.data.authSettings.sso.clientSecretSet).toBe(true);
  });
});

describe('customer portal self-service', () => {
  it('is off until a portal opts in, then lets the customer update details and ask for a callback', async () => {
    const c = await makeContact(app, t, 'self');
    const portal = await makePortal(app, t, 'customer');
    const u = await portalUser(app, t, portal, { email: c.email, personId: c.personId, roleKey: 'customer_admin' });
    expect((await pget(app, u.token, '/portal/contact')).status).toBe(403);
    expect((await ppost(app, u.token, '/portal/callbacks', { phone: '+2348012345678' })).status).toBe(403);
    expect((await pget(app, u.token, '/portal/me')).body.data.capabilities).toMatchObject({ contact: false, callback: false, invoices: false });

    await A.raw('patch', `/portals/${portal.portalId}`).send({ settings: { features: { contact: true, callback: true, invoices: true, chat: true } } });
    expect((await pget(app, u.token, '/portal/me')).body.data.capabilities).toMatchObject({ contact: true, callback: true, invoices: true, chat: true });

    const upd = await ppatch(app, u.token, '/portal/contact', { name: 'Ada Lovelace', phone: '+234 801 234 5678' });
    expect(upd.status).toBe(200);
    expect(upd.body.data).toMatchObject({ name: 'Ada Lovelace', phone: '+2348012345678' });
    const person = await dbs.withTenantTx(sys(), (tx) => row<{ n: { firstName: string; lastName: string } }>(tx, sql`select name as n from person where id = ${c.personId}`));
    expect(person!.n).toEqual({ firstName: 'Ada', lastName: 'Lovelace' });
    expect((await ppatch(app, u.token, '/portal/contact', { phone: 'abc' })).status).toBe(400);

    const cb = await ppost(app, u.token, '/portal/callbacks', { phone: '+2348012345678', topic: 'Billing question' });
    expect(cb.status).toBe(201);
    const list = await A.get(`/portals/${portal.portalId}/callbacks`);
    expect(list.body.data[0]).toMatchObject({ phone: '+2348012345678', topic: 'Billing question', status: 'open', email: c.email });
    expect((await A.raw('patch', `/portals/${portal.portalId}/callbacks/${cb.body.data.id}`).send({ status: 'done' })).body.data.status).toBe('done');
    expect((await pget(app, u.token, '/portal/callbacks')).body.data[0].status).toBe('done');

    expect((await pget(app, u.token, '/portal/invoices')).status).toBe(200);
    expect((await pget(app, u.token, '/portal/chat')).status).toBe(200);
    // Contacts who are not account admins cannot see invoices.
    const c2 = await makeContact(app, t, 'plain');
    const u2 = await portalUser(app, t, portal, { email: c2.email, personId: c2.personId });
    expect((await pget(app, u2.token, '/portal/invoices')).status).toBe(403);
  });
});

describe('booking WhatsApp reminders', () => {
  it('sends one reminder an hour before, only for pages that turned it on, and never twice', async () => {
    const sent: { kind: string; to: string }[] = [];
    internals(app.get(BookingService)).messenger = { whatsapp: async (_t: string, m: { kind: string; to: string }) => { sent.push({ kind: m.kind, to: m.to }); return { ok: true as const }; } };
    const mk = async (whatsapp: boolean, slug: string, startsInMin: number, phone: string | null) => {
      const ids = await dbs.withTenantTx(sys(), async (tx) => {
        const p = await row<{ id: string }>(tx, sql`insert into booking_page (tenant_id, slug, title, host_email, whatsapp_enabled) values (${t.tenantId}, ${slug}, 'Intro call', 'host@example.com', ${whatsapp}) returning id`);
        const b = await row<{ id: string }>(tx, sql`insert into booking (tenant_id, page_id, guest_name, guest_email, guest_phone, starts_at, ends_at)
          values (${t.tenantId}, ${p!.id}, 'Guest', 'g@example.com', ${phone}, now() + make_interval(mins => ${startsInMin}), now() + make_interval(mins => ${startsInMin + 30})) returning id`);
        return b!.id;
      });
      return ids;
    };
    const due = await mk(true, `due-${Date.now()}`, 45, '+2348011111111');
    await mk(true, `far-${Date.now()}`, 300, '+2348022222222');
    await mk(false, `off-${Date.now()}`, 45, '+2348033333333');
    await mk(true, `nophone-${Date.now()}`, 45, null);
    const svc = app.get(BookingService);
    expect(await svc.sendDueReminders()).toBeGreaterThanOrEqual(1);
    // The shared test database may hold due bookings from other runs; only this tenant's numbers matter.
    expect(sent.filter((m) => m.to.startsWith('+23480') && ['+2348011111111', '+2348022222222', '+2348033333333'].includes(m.to))).toEqual([{ kind: 'reminder', to: '+2348011111111' }]);
    expect(await svc.sendDueReminders()).toBe(0);
    const status = await dbs.withTenantTx(sys(), (tx) => row<{ whatsapp_status: string }>(tx, sql`select whatsapp_status from booking where id = ${due}`));
    expect(status!.whatsapp_status).toBe('reminder_sent');
  });
});

describe('opt-in requests (double opt-in)', () => {
  it('records consent only after the contact confirms the link', async () => {
    const outbox: { channel: string; to: string; link: string }[] = [];
    internals(app.get(OptinService)).messenger = { send: async (_t: string, m: { channel: string; to: string; link: string }) => { outbox.push(m); return { ok: true as const }; } };
    const email = `optin-${Date.now()}@example.com`;
    const created = await A.post('/records/person', { name: { firstName: 'Opt', lastName: 'In' }, emails: { primaryEmail: email, additionalEmails: [] } });
    const personId = created.body.data.id as string;

    const sendRes = await A.raw('post', '/consent/optin-requests').send({ channel: 'EMAIL', personIds: [personId] });
    expect(sendRes.status).toBe(200);
    expect(sendRes.body.data).toMatchObject({ sent: 1, failed: 0 });
    expect(outbox[0]).toMatchObject({ channel: 'EMAIL', to: email });
    const token = outbox[0]!.link.split('/optin/')[1]!;
    const before = await dbs.withTenantTx(sys(), (tx) => row(tx, sql`select 1 from consent_record where person_id = ${personId} and channel = 'EMAIL' and status = 'GRANTED'`));
    expect(before).toBeUndefined();

    expect((await http().get(`/api/v1/public/optin/${token}`)).body.data).toMatchObject({ channel: 'EMAIL', status: 'pending' });
    expect((await http().get('/api/v1/public/optin/koi_bad')).status).toBe(404);
    expect((await http().post(`/api/v1/public/optin/${token}/confirm`)).status).toBe(200);
    const after = await dbs.withTenantTx(sys(), (tx) => row<{ source: string }>(tx, sql`select source from consent_record where person_id = ${personId} and channel = 'EMAIL' and status = 'GRANTED'`));
    expect(after!.source).toBe('double_opt_in');
    expect((await http().post(`/api/v1/public/optin/${token}/confirm`)).status).toBe(200);
    expect((await A.get('/consent/optin-summary')).body.data).toMatchObject({ confirmed: 1, pending: 0 });
    // Someone who already agreed is not asked again.
    const again = await A.raw('post', '/consent/optin-requests').send({ channel: 'EMAIL', personIds: [personId] });
    expect(again.body.data).toMatchObject({ sent: 0, alreadyConsented: 1 });
  });
});

describe('encryption key rotation', () => {
  it('re-encrypts stored values in the background, keeps them readable and forgets the old key', async () => {
    expect((await A.raw('put', '/compliance/encrypted-fields/person/jobTitle').send({ encrypted: true })).status).toBe(200);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await A.post('/records/person', { name: { firstName: 'Rot', lastName: String(i) }, jobTitle: `Title ${i}` })).body.data.id);
    const rawTitle = async (id: string) => (await dbs.withTenantTx(sys(), (tx) => row<{ j: string }>(tx, sql`select job_title as j from person where id = ${id}`)))!.j;
    const before = await rawTitle(ids[0]!);

    const started = await A.raw('post', '/compliance/key-rotation');
    expect(started.status).toBe(202);
    expect(started.body.data).toMatchObject({ status: 'running', toVersion: 2 });
    expect((await A.raw('post', '/compliance/key-rotation')).status).toBeLessThan(500);

    let status = (await A.get('/compliance/key-rotation')).body.data;
    for (let i = 0; i < 50 && status.rotation.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 200));
      status = (await A.get('/compliance/key-rotation')).body.data;
    }
    expect(status.rotation.status).toBe('done');
    expect(status.keyVersion).toBe(2);
    expect(status.rotation.processed).toBeGreaterThanOrEqual(3);
    expect(await rawTitle(ids[0]!)).not.toBe(before);
    for (let i = 0; i < 3; i++) expect((await A.get(`/records/person/${ids[i]}`)).body.data.jobTitle).toBe(`Title ${i}`);
    const key = await dbs.withTenantTx(sys(), (tx) => row<{ previous_wrapped_key: string | null }>(tx, sql`select previous_wrapped_key from tenant_data_key`));
    expect(key!.previous_wrapped_key).toBeNull();
    const hit = await A.post('/records/person/query', { filter: { jobTitle: { eq: 'Title 1' } } });
    expect(hit.body.data.map((x: { id: string }) => x.id)).toContain(ids[1]);
  });
});
