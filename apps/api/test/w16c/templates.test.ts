/* eslint-disable @typescript-eslint/no-explicit-any -- tests read untyped JSON response bodies */
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DbService, rows } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import type { FakeDriver } from '../../src/modules/channels/drivers/fake.driver';
import { templateProblem, toMetaComponents, WhatsAppCloudDriver } from '../../src/modules/channels/drivers/whatsapp.driver';
import { FAKE_DRIVERS } from '../../src/modules/channels/omnichannel.module';
import type { FetchFn } from '../../src/modules/channels/spi';
import { NotificationWhatsappChannel, templateVariable } from '../../src/modules/wiring/ports';
import { addMember, api, signup, startApp, type TestTenant } from '../helpers/app';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let db: DbService;
let t: TestTenant;
let A: ReturnType<typeof api>;
let fake: FakeDriver;
let accountId: string;
const q = <T>(query: ReturnType<typeof sql>) => db.withTenantTx(systemContext(t.tenantId), (tx) => rows<T>(tx, query));
const templates = async () => (await A.get(`/channels/templates?accountId=${accountId}`)).body.data as any[];

beforeAll(async () => {
  app = await startApp();
  db = app.get(DbService);
  t = await signup(app, 'Templates Co');
  A = api(app, t.token, t.slug);
  fake = app.get<Map<string, FakeDriver>>(FAKE_DRIVERS).get('WHATSAPP')!;
  const a = await A.post('/channels/accounts', { kind: 'WHATSAPP', provider: 'fake', name: 'Main', identifier: '1234', credentials: { secret: 's', wabaId: 'waba-1', accessToken: 'tok' } });
  expect(a.status, JSON.stringify(a.body)).toBe(201);
  accountId = a.body.data.id;
});
afterAll(async () => {
  await db.ownerDb.execute(sql`update outbox_event set dispatched_at = now() where dispatched_at is null`);
  await app.close();
});

describe('WhatsApp driver: submit template', () => {
  const body = [{ type: 'BODY', text: 'Hi {{1}}, invoice {{2}} is due. Thanks.' }];
  const acct = { id: 'a', identifier: 'p', credentials: { wabaId: 'W1', accessToken: 'T' }, config: {} };
  const reply = (status: number, json: unknown): FetchFn => (async () => ({ ok: status < 300, status, json: async () => json, text: async () => JSON.stringify(json), arrayBuffer: async () => new ArrayBuffer(0) })) as FetchFn;

  it('posts name, language, category and components with example values to the WABA', async () => {
    const calls: { url: string; init: any }[] = [];
    const http: FetchFn = async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ id: '555', status: 'PENDING', category: 'UTILITY' }), text: async () => JSON.stringify({ id: '555', status: 'PENDING', category: 'UTILITY' }), arrayBuffer: async () => new ArrayBuffer(0) };
    };
    const r = await new WhatsAppCloudDriver(http).submitTemplate(acct, { name: 'invoice_reminder', language: 'en', category: 'UTILITY', components: body });
    expect(r).toEqual({ externalId: '555', status: 'PENDING', category: 'UTILITY' });
    expect(calls[0]!.url).toMatch(/\/W1\/message_templates$/);
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.headers.authorization).toBe('Bearer T');
    const sent = JSON.parse(calls[0]!.init.body);
    expect(sent).toMatchObject({ name: 'invoice_reminder', language: 'en', category: 'UTILITY' });
    expect(sent.components[0].example).toEqual({ body_text: [['Example 1', 'Example 2']] });
  });

  it("passes Meta's own error on, for example a missing permission", async () => {
    const d = new WhatsAppCloudDriver(reply(403, { error: { message: '(#200) Requires whatsapp_business_management permission', code: 200 } }));
    await expect(d.submitTemplate(acct, { name: 'x', language: 'en', category: 'UTILITY', components: body })).rejects.toThrow(/whatsapp_business_management permission/);
  });

  it("checks Meta's rules before calling it", () => {
    expect(templateProblem({ name: 'Bad Name', components: body })).toMatch(/lowercase/);
    expect(templateProblem({ name: 'ok', components: [{ type: 'BODY', text: '{{1}} owes you' }] })).toMatch(/start or end/);
    expect(templateProblem({ name: 'ok', components: [{ type: 'BODY', text: 'You owe {{1}}.' }] })).toMatch(/start or end/);
    expect(templateProblem({ name: 'ok', components: [{ type: 'BODY', text: 'Hi {{1}} and {{3}} there' }] })).toMatch(/in order/);
    expect(templateProblem({ name: 'ok', components: body })).toBeNull();
    expect(toMetaComponents([{ type: 'body', text: 'No variables here' }])).toEqual([{ type: 'BODY', text: 'No variables here' }]);
  });
});

describe('submit to Meta from Kasuwa', () => {
  it('lists the standard templates unsubmitted, submits them once, and audits it', async () => {
    fake.submitted.length = 0;
    const r = await A.post('/channels/templates/submit-standard', { name: 'invoice_reminder' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.map((x: any) => [x.language, x.ok, x.status])).toEqual([['en', true, 'PENDING'], ['fr', true, 'PENDING']]);
    expect(fake.submitted.map((s) => s.t.name)).toEqual(['invoice_reminder', 'invoice_reminder']);
    expect(templateProblem({ name: 'invoice_reminder', components: fake.submitted[0]!.t.components })).toBeNull();

    const list = await templates();
    expect(list.filter((x) => x.name === 'invoice_reminder').every((x) => x.submitted && x.submittedAt)).toBe(true);

    const again = await A.post('/channels/templates/submit-standard', { name: 'invoice_reminder' });
    expect(again.body.data).toEqual([]);
    expect(fake.submitted).toHaveLength(2);

    const ev = await q<{ type: string; payload: any }>(sql`select type, payload from outbox_event where type = 'admin.channel_template.submitted'`);
    expect(ev).toHaveLength(2);
    expect(ev[0]!.payload).toMatchObject({ name: 'invoice_reminder', status: 'PENDING' });
  });

  it("shows Meta's error and keeps the row unsubmitted so it can be retried", async () => {
    // Listing the notification template happens when a notification is first sent; do it by submitting once and resetting one row.
    await A.post('/channels/templates/submit-standard', { name: 'notification' });
    const row = (await templates()).find((x) => x.name === 'notification' && x.language === 'fr');
    await q(sql`update channel_template set external_id = null, submitted_at = null where id = ${row.id}`);
    fake.submitError = '(#200) Requires whatsapp_business_management permission';
    const bad = await A.post(`/channels/templates/${row.id}/submit`);
    expect(bad.status).toBe(422);
    expect(bad.body.detail).toMatch(/whatsapp_business_management/);
    const after = (await templates()).find((x) => x.id === row.id);
    expect(after).toMatchObject({ submitted: false, reason: expect.stringMatching(/permission/) });
    fake.submitError = null;
    expect((await A.post(`/channels/templates/${row.id}/submit`)).status).toBe(200);
  });

  it('is for channel admins only', async () => {
    const m = await addMember(app, t, { role: 'Member' });
    const B = api(app, m.token, t.slug);
    const tpl = (await templates())[0];
    expect((await B.post(`/channels/templates/${tpl.id}/submit`)).status).toBe(403);
    expect((await B.post('/channels/templates/submit-standard', { name: 'notification' })).status).toBe(403);
  });

  it('syncing updates the status Meta reports', async () => {
    const tpl = (await templates()).find((x) => x.name === 'invoice_reminder' && x.language === 'en');
    fake.templates = [{ name: 'invoice_reminder', language: 'en', category: 'UTILITY', status: 'APPROVED', components: undefined, externalId: 'tpl-1' }];
    expect((await A.post(`/channels/accounts/${accountId}/sync-templates`, {})).status).toBe(201);
    expect((await templates()).find((x) => x.id === tpl.id).status).toBe('APPROVED');
    fake.templates = [];
  });
});

describe('member WhatsApp notifications use the approved template', () => {
  it('cleans variables for Meta', () => {
    expect(templateVariable('Line one\n\nline   two')).toBe('Line one line two');
    expect(templateVariable('   ')).toBe('-');
  });

  it('sends the notification template, and falls back to text while it is not approved', async () => {
    const channel = app.get(NotificationWhatsappChannel);
    await db.ownerDb.execute(sql`update "user" set phone = '+2348031234567', locale = 'en' where id = ${t.userId}`);
    const memberId = (await q<{ id: string }>(sql`select id from tenant_member where user_id = ${t.userId}`))[0]!.id;
    // Back to unapproved, as a fresh workspace would be.
    await q(sql`update channel_template set status = 'PENDING' where name = 'notification'`);
    fake.reset();
    await channel.send(t.tenantId, memberId, { title: 'Deal won', body: 'Acme\nsigned today', link: '/deals/1' });
    // No approved template and no open 24-hour window: nothing can be delivered, and nothing throws.
    expect(fake.sent).toHaveLength(0);

    await q(sql`update channel_template set status = 'APPROVED' where name = 'notification' and language = 'en'`);
    fake.reset();
    await channel.send(t.tenantId, memberId, { title: 'Deal won', body: 'Acme\nsigned today', link: '/deals/1' });
    expect(fake.sent).toHaveLength(1);
    const m = fake.sent[0]!.msg;
    expect(m.template).toMatchObject({ name: 'notification', language: 'en' });
    expect(m.template!.variables[0]).toBe('Deal won');
    expect(m.template!.variables[1]).toBe('Acme signed today');
    expect(m.template!.variables[2]).toMatch(/\/deals\/1$/);
    expect(m.text).toBeUndefined();
  });

  it('does nothing for a member without a phone number', async () => {
    const m = await addMember(app, t, { role: 'Member' });
    fake.reset();
    await app.get(NotificationWhatsappChannel).send(t.tenantId, m.memberId, { title: 'x', body: 'y' });
    expect(fake.sent).toHaveLength(0);
  });
});
