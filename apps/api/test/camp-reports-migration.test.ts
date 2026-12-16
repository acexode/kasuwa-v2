import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, row, rows } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { CONSENT_PORT, type ConsentPort } from '../src/modules/consent/consent.port';
import { api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let dbs: DbService;
const dir = mkdtempSync(join(tmpdir(), 'kasuwa-mig-'));
const file = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };
const tx = <T>(t: TestTenant, fn: Parameters<DbService['withTenantTx']>[1]) => dbs.withTenantTx(systemContext(t.tenantId), fn) as Promise<T>;

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  a = await signup(app);
  b = await signup(app);
  A = api(app, a.token, a.slug);
});
afterAll(async () => void (await app?.close()));

const upload = (t: TestTenant, path: string, fields: Record<string, string>, route = '/api/v1/import-suppression') => {
  let r = request(app.getHttpServer()).post(route).set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug);
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r.attach('file', path);
};

describe('Zoho migration', () => {
  let importId: string;

  it('warns before a contacts import when no suppression data has been loaded', async () => {
    const people = file('people.csv', 'First Name,Last Name,Email,Email Opt Out\nAda,Obi,ada@example.com,true\nBola,Ade,bola@example.com,false\n');
    const up = await upload(a, people, { object: 'person' }, '/api/v1/imports');
    expect(up.status).toBe(201);
    importId = up.body.data.id;
    const preset = (await A.post(`/imports/${importId}/apply-preset`, { presetId: 'zoho-crm-contacts' })).body.data;
    expect(preset.matched.map((m: { target: string }) => m.target)).toEqual(['name.firstName', 'name.lastName', 'emails.primaryEmail']);
    expect(preset.unmatchedHeaders).toEqual(['Email Opt Out']);
    await A.raw('put' as never, `/imports/${importId}/config`).send({ headerRow: 1, mapping: preset.mapping, options: { dedup: 'skip' } });
    const pf = (await A.get(`/imports/${importId}/preflight?presetId=zoho-crm-contacts`)).body.data;
    expect(pf.ok).toBe(false);
    expect(pf.warnings.map((w: { code: string }) => w.code)).toEqual(['NO_SUPPRESSION_DATA', 'OPT_OUT_COLUMN_UNMAPPED', 'UNVERIFIED_PRESET']);
  });

  it('validates every row, not just the first 500', async () => {
    const lines = ['First Name,Last Name,Email'];
    for (let i = 0; i < 700; i++) lines.push(`F${i},L${i},${i === 650 ? 'not-an-email' : `v${i}@example.com`}`);
    const up = await upload(a, file('big.csv', lines.join('\n')), { object: 'person' }, '/api/v1/imports');
    const id = up.body.data.id;
    const pre = (await A.get(`/imports/${id}/preview`)).body.data;
    await A.raw('put' as never, `/imports/${id}/config`).send({ headerRow: 1, mapping: pre.suggestedMapping, options: { dedup: 'create' } });
    expect((await A.post(`/imports/${id}/validate`)).body.data).toMatchObject({ checked: 500, invalid: 0 }); // the old check misses row 651
    const all = (await A.post(`/imports/${id}/validate-all`)).body.data;
    expect(all).toMatchObject({ checked: 700, invalid: 1, wholeFile: true });
    expect(all.errors[0].rowNumber).toBe(652);
  });

  it('lists presets', async () => {
    const r = (await A.get('/import-presets?object=ticket')).body.data;
    expect(r.map((p: { id: string }) => p.id)).toEqual(['zoho-desk-tickets']);
  });

  it('imports an unsubscribed list into suppression and the consent ledger, idempotently', async () => {
    const p = file('unsub.csv', 'Contact Email,Unsubscribed Time\nAda@Example.com,2025-01-01\nchi@example.com,2025-01-02\nnot-an-email,x\nada@example.com,dup\n');
    const r1 = await upload(a, p, { kind: 'unsubscribed' });
    expect(r1.status).toBe(201);
    expect(r1.body.data).toMatchObject({ totalRows: 4, validEmails: 2, invalidRows: 1, duplicatesInFile: 1, newlySuppressed: 2, alreadySuppressed: 0, consentWithdrawn: 2 });
    const sup = await tx<{ email: string; reason: string; source: string }[]>(a, (t) => rows(t, sql`select email, reason, source from email_suppression order by email`));
    expect(sup).toEqual([{ email: 'ada@example.com', reason: 'unsubscribe', source: 'zoho-import' }, { email: 'chi@example.com', reason: 'unsubscribe', source: 'zoho-import' }]);
    const again = await upload(a, p, { kind: 'unsubscribed' });
    expect(again.body.data).toMatchObject({ newlySuppressed: 0, alreadySuppressed: 2, consentWithdrawn: 0 });
  });

  it('keeps hard bounces and spam complaints, ignores soft bounces, and tenants stay separate', async () => {
    const hb = await upload(a, file('hb.csv', 'Email\nbounce@example.com\n'), { kind: 'hard_bounce' });
    expect(hb.body.data).toMatchObject({ newlySuppressed: 1, consentWithdrawn: 0 });
    const spam = await upload(a, file('spam.csv', 'Email\ncomplainer@example.com\n'), { kind: 'spam_complaint' });
    expect(spam.body.data).toMatchObject({ newlySuppressed: 1, consentWithdrawn: 1 });
    const soft = await upload(a, file('soft.csv', 'Email\nsoft@example.com\n'), { kind: 'soft_bounce' });
    expect(soft.body.data).toMatchObject({ newlySuppressed: 0, ignored: 1 });
    const reasons = await tx<{ email: string; reason: string }[]>(a, (t) => rows(t, sql`select email, reason from email_suppression where email in ('bounce@example.com', 'complainer@example.com', 'soft@example.com') order by email`));
    expect(reasons).toEqual([{ email: 'bounce@example.com', reason: 'bounce' }, { email: 'complainer@example.com', reason: 'complaint' }]);
    expect(await tx<unknown[]>(b, (t) => rows(t, sql`select 1 from email_suppression`))).toHaveLength(0);
  });

  it('reads the opt-out flag of a CRM contacts export', async () => {
    const r = await upload(a, file('crm.csv', 'First Name,Email,Email Opt Out\nAda,crm1@example.com,true\nBola,crm2@example.com,false\n'), { kind: 'crm_opt_out' });
    expect(r.body.data).toMatchObject({ validEmails: 1, newlySuppressed: 1 });
    expect(r.body.data.warnings.join(' ')).toMatch(/not flagged/);
  });

  it('rejects an unusable file with a readable message', async () => {
    const r = await upload(a, file('bad.csv', 'a,b\n1,2\n'), { kind: 'unsubscribed' });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/No email column/);
  });

  it('imports a mailing list into a campaign list and links existing contacts', async () => {
    await A.post('/records/person', { name: { firstName: 'Dee', lastName: 'Eze' }, emails: { primaryEmail: 'dee@example.com' } });
    const r = await upload(a, file('list.csv', 'First Name,Last Name,Contact Email\nDee,Eze,dee@example.com\nAda,Obi,ada@example.com\n'), { kind: 'mailing_list', listName: 'Newsletter' });
    expect(r.body.data).toMatchObject({ listMembersAdded: 2, suppressedListMembers: 1 });
    expect(r.body.data.warnings.join(' ')).toMatch(/suppressed/);
    const members = await tx<{ email: string; person: boolean }[]>(a, (t) => rows(t, sql`select email, person_id is not null person from campaign_list_member where list_id = ${r.body.data.listId} order by email`));
    expect(members).toEqual([{ email: 'ada@example.com', person: false }, { email: 'dee@example.com', person: true }]);
  });

  it('blocks marketing email to an opted-out address even for a contact created after the import', async () => {
    const created = (await A.post('/records/person', { name: { firstName: 'Ada', lastName: 'Obi' }, emails: { primaryEmail: 'chi@example.com' } })).body.data;
    const port = app.get<ConsentPort>(CONSENT_PORT);
    const d = await port.canContact(created.id, 'EMAIL', 'marketing', { ctx: systemContext(a.tenantId) });
    expect(d.allowed).toBe(false);
  });

  it('pre-flight is clear once opt-out data is loaded, and history is logged', async () => {
    const pf = (await A.get(`/imports/${importId}/preflight`)).body.data;
    expect(pf.warnings.map((w: { code: string }) => w.code)).toEqual([]); // the opt-out column is covered: a crm_opt_out file was imported above
    const hist = (await A.get('/import-suppression/history')).body.data;
    expect(hist.length).toBeGreaterThanOrEqual(6);
  });
});

describe('campaign reports', () => {
  const run = Math.random().toString(36).slice(2, 8);
  let c1: string;
  let c2: string;
  const sentAt = '2026-12-01T10:00:00Z';
  const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
  const APPLE = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

  beforeAll(async () => {
    await tx(a, async (t) => {
      const mk = async (name: string, body: string) => (await row<{ id: string }>(t, sql`insert into message_campaign (tenant_id, name, subject, body_html, from_email, status, sent_at) values (${a.tenantId}, ${name}, ${'Subj ' + name}, ${body}, 'x@example.com', 'sent', ${sentAt}) returning id`))!.id;
      c1 = await mk('First', '<p><a href="https://ex.com/a">A</a> <a href="https://ex.com/b">B</a> <a href="https://app/unsubscribe/x">u</a></p>');
      c2 = await mk('Second', '<p><a href="https://ex.com/a">A</a></p>');
      const del = async (campaign: string, email: string, status: string) =>
        (await row<{ id: string }>(t, sql`insert into campaign_delivery (tenant_id, campaign_id, email, status, sent_at) values (${a.tenantId}, ${campaign}, ${email}, ${status}, ${sentAt}) returning id`))!.id;
      const link = (code: string, d: string) => t.execute(sql`insert into short_link (code, tenant_id, target_url, delivery_id) values (${code}, ${a.tenantId}, 'https://ex.com/a', ${d})`);
      const ev = (d: string, kind: string, at: string, o: { ua?: string; bot?: boolean; code?: string; country?: string; city?: string; mpp?: boolean; reason?: string; detail?: object } = {}) =>
        t.execute(sql`insert into email_event (tenant_id, kind, delivery_id, link_code, is_bot, user_agent, country, city, is_apple_mpp, reason, detail, created_at)
          values (${a.tenantId}, ${kind}, ${d}, ${o.code ?? null}, ${o.bot ?? false}, ${o.ua ?? null}, ${o.country ?? null}, ${o.city ?? null}, ${o.mpp ?? false}, ${o.reason ?? null}, ${JSON.stringify(o.detail ?? {})}::jsonb, ${at})`);
      const d1 = await del(c1, 'ada@r.com', 'delivered');
      const d2 = await del(c1, 'bola@r.com', 'delivered');
      const d3 = await del(c1, 'cy@r.com', 'delivered');
      const d4 = await del(c1, 'dee@r.com', 'bounced');
      const d5 = await del(c1, 'eve@r.com', 'delivered');
      await link(`${run}1`, d1); await link(`${run}2`, d2); await link(`${run}3`, d5);
      await ev(d1, 'open', '2026-12-01T11:00:00Z', { ua: CHROME, country: 'NG', city: 'Lagos' });
      await ev(d1, 'click', '2026-12-01T11:01:00Z', { code: `${run}1`, ua: CHROME });
      await ev(d2, 'open', '2026-12-01T10:00:02Z', { ua: APPLE, country: 'US', mpp: true });
      await ev(d2, 'click', '2026-12-01T10:00:02Z', { code: `${run}2`, ua: APPLE }); // scanner: 2 seconds after send
      await ev(d3, 'open', '2026-12-01T12:00:00Z', { ua: 'GoogleImageProxy', bot: true });
      await ev(d4, 'bounce', '2026-12-01T10:05:00Z', { reason: 'Mailbox does not exist', detail: { permanent: true } });
      await ev(d5, 'open', '2026-12-01T13:00:00Z', { ua: IPHONE, country: 'GH', city: 'Accra' });
      await t.execute(sql`update campaign_delivery set opened_at = '2026-12-01T11:00:00Z', clicked_at = '2026-12-01T11:01:00Z', unsubscribed_at = '2026-12-01T11:05:00Z' where id = ${d1}`);
      await ev(d1, 'unsubscribe', '2026-12-01T11:05:00Z', { detail: { topicId: null } });
      const e1 = await del(c2, 'ada@r.com', 'delivered');
      await t.execute(sql`update campaign_delivery set opened_at = '2026-12-02T10:00:00Z', sent_at = '2026-12-02T09:00:00Z' where id = ${e1}`);
      await ev(e1, 'open', '2026-12-02T10:00:00Z', { ua: CHROME, country: 'NG', city: 'Lagos' });
    });
  });

  it('per-link report and click map exclude scanner clicks and show unclicked links in order', async () => {
    const r = (await A.get(`/campaign-reports/${c1}/links`)).body.data;
    expect(r.links.map((l: { url: string; uniqueClickers: number; position: number }) => [l.position, l.url, l.uniqueClickers])).toEqual([[1, 'https://ex.com/a', 1], [2, 'https://ex.com/b', 0]]);
    expect(r.filtered.scannerClicks).toBe(1);
    expect(r.annotatedHtml).toContain('#1: 1 clicker');
    expect(r.annotatedHtml).not.toContain('<script');
  });

  it('metrics count people not events, separate Apple Mail and bot opens', async () => {
    const m = (await A.get(`/campaign-reports/${c1}`)).body.data.metrics;
    expect(m).toMatchObject({ recipients: 5, bounced: 1, unsubscribed: 1, humanOpens: 3, appleMailOpens: 1, botOpens: 1, uniqueClickers: 1, scannerClicks: 1 });
    expect(m.rates.openPctExcludingApple).toBeLessThan(m.rates.openPct);
  });

  it('geography uses country and city, leaves out Apple proxy opens and says so', async () => {
    const g = (await A.get(`/campaign-reports/${c1}/geography`)).body.data;
    expect(g.countries.map((c: { country: string }) => c.country).sort()).toEqual(['GH', 'NG']);
    expect(g.excludedProxyOpens).toBe(1);
    expect(g.cities.map((c: { city: string }) => c.city).sort()).toEqual(['Accra', 'Lagos']);
    expect(JSON.stringify(g)).not.toMatch(/\d+\.\d+\.\d+\.\d+/); // no IP address anywhere
  });

  it('devices and clients come from the user agent', async () => {
    const d = (await A.get(`/campaign-reports/${c1}/devices`)).body.data;
    expect(Object.fromEntries(d.deviceTypes.map((x: { key: string; count: number }) => [x.key, x.count]))).toEqual({ desktop: 2, mobile: 1 });
    expect(d.emailClients.map((x: { key: string }) => x.key).sort()).toEqual(['Apple Mail', 'Chrome (webmail)', 'Safari (webmail)']);
  });

  it('bounce and unsubscribe reasons, with "not given" when none was recorded', async () => {
    const r = (await A.get(`/campaign-reports/${c1}/reasons`)).body.data;
    expect(r.bounceReasons).toEqual([{ reason: 'Mailbox does not exist', count: 1 }]);
    expect(r.unsubscribeReasons).toEqual([{ reason: 'Not given', count: 1 }]);
  });

  it('compares campaigns side by side and validates the ids', async () => {
    const r = (await A.get(`/campaign-reports/compare?ids=${c1},${c2}`)).body.data;
    expect(r.campaigns.map((c: { name: string }) => c.name)).toEqual(['First', 'Second']);
    expect(r.best.unsubscribePct).toBe(c2);
    expect((await A.get(`/campaign-reports/compare?ids=${c1}`)).status).toBe(400);
  });

  it('per-contact history across campaigns', async () => {
    const h = (await A.get('/campaign-reports/contact?email=ADA@r.com')).body.data;
    expect(h.campaigns.map((c: { name: string }) => c.name)).toEqual(['Second', 'First']);
    expect(h.summary).toMatchObject({ opened: 2, clicked: 1, unsubscribed: 1 });
    const first = h.campaigns.find((c: { name: string }) => c.name === 'First');
    expect(first.events.map((e: { kind: string }) => e.kind)).toEqual(['open', 'click', 'unsubscribe']);
  });

  it('is tenant-isolated', async () => {
    const B = api(app, b.token, b.slug);
    expect((await B.get(`/campaign-reports/${c1}`)).status).toBe(404);
    expect((await B.get('/campaign-reports/contact?email=ada@r.com')).body.data.campaigns).toEqual([]);
  });
});
