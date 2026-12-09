import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, row } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { SendGateService } from '../../src/modules/marketing/send-gate';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let dbs: DbService;
const q = <T>(fn: Parameters<DbService['withTenantTx']>[1]) => dbs.withTenantTx(systemContext(t.tenantId), fn as never) as Promise<T>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W23C Channels');
  A = api(app, t.token, t.slug);
  dbs = app.get(DbService);
});
afterAll(async () => { await app?.close(); });

describe('email sending settings', () => {
  it('starts with tracking on and no default sender', async () => {
    const r = await A.get('/email/sending-settings');
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ defaultFromName: null, defaultFromEmail: null, replyTo: null, trackOpens: true, trackClicks: true });
  });

  it('saves, rejects a bad address, and gives campaigns the default sender and reply-to', async () => {
    expect((await A.put('/email/sending-settings', { defaultFromEmail: 'nope', trackOpens: true, trackClicks: true })).status).toBe(400);
    const saved = await A.put('/email/sending-settings', { defaultFromName: 'Sahel', defaultFromEmail: 'Hello@Sahel.example', replyTo: 'support@sahel.example', trackOpens: false, trackClicks: true });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({ defaultFromName: 'Sahel', defaultFromEmail: 'hello@sahel.example', replyTo: 'support@sahel.example', trackOpens: false });
    const c = await A.post('/campaigns', { name: 'No sender', subject: 'Hi', bodyHtml: '<p>Hi</p>' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const got = await A.get(`/campaigns/${c.body.data.id}`);
    expect(got.body.data).toMatchObject({ from_email: 'hello@sahel.example', from_name: 'Sahel', reply_to: 'support@sahel.example' });
  });

  it('refuses a campaign with no sender when no default exists', async () => {
    const other = await signup(app, 'W23C Nosender');
    const r = await api(app, other.token, other.slug).post('/campaigns', { name: 'x', subject: 'x', bodyHtml: '<p>x</p>' });
    expect(r.status).toBe(400);
  });
});

describe('payment matching rules', () => {
  it('are all on by default and can be turned off one by one', async () => {
    expect((await A.get('/payments/matching-rules')).body.data).toEqual({ matchByLink: true, matchByReference: true, suggestMatches: true, sendReceipts: true });
    const r = await A.put('/payments/matching-rules', { matchByLink: false, matchByReference: true, suggestMatches: false, sendReceipts: true });
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ matchByLink: false, matchByReference: true, suggestMatches: false, sendReceipts: true });
    expect((await A.put('/payments/matching-rules', { matchByLink: true })).status).toBe(400);
  });
});

describe('marketing blocked days', () => {
  it('saves weekdays and dates, and the send gate holds messages until the next open day', async () => {
    const r = await A.put('/marketing/settings', { frequencyCapEnabled: false, frequencyCapMax: 3, blockedWeekdays: [0, 6], blockedDates: ['2026-12-25'] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data).toMatchObject({ blockedWeekdays: [0, 6], blockedDates: ['2026-12-25'] });
    const person = await q<{ id: string }>((tx) => row(tx, sql`insert into person (tenant_id, name) values (${t.tenantId}, '{}') returning id`));
    const gate = new SendGateService();
    const at = (iso: string) => dbs.withTenantTx(systemContext(t.tenantId), (tx) => gate.capCheck(tx, t.tenantId, person!.id, { allowed: true }, true, new Date(iso)));
    // Saturday 2026-12-05 noon in Lagos: blocked, next open day is Monday.
    const sat = await at('2026-12-05T11:00:00Z');
    expect(sat).toMatchObject({ allowed: false, reason: 'blocked_day' });
    expect(sat.retryAt!.toISOString()).toBe('2026-12-06T23:00:00.000Z');
    // A weekday is open; the dated holiday is blocked even though a Friday.
    expect((await at('2026-12-09T11:00:00Z')).allowed).toBe(true);
    expect(await at('2026-12-25T11:00:00Z')).toMatchObject({ allowed: false, reason: 'blocked_day' });
  });
});

describe('call recording upload', () => {
  const ivrWith = (fileId: string) => ({
    keys: [{ key: '1', name: 'Billing', action: 'MESSAGE', message: { mode: 'RECORDING', text: '', recording: { name: 'welcome.mp3', seconds: 12, fileId } } }],
  });

  it('refuses a recording that points at no file', async () => {
    const r = await A.put('/telephony/ivr', ivrWith('018f0000-0000-7000-8000-000000000000'));
    expect(r.status).toBe(400);
  });

  it('refuses a file that is not audio and dates an audio one', async () => {
    const mk = (name: string, mime: string) => q<{ id: string }>((tx) => row(tx, sql`insert into stored_file (tenant_id, storage_key, name, mime_type, size) values (${t.tenantId}, ${`k/${name}`}, ${name}, ${mime}, 10) returning id`));
    const doc = await mk('notes.pdf', 'application/pdf');
    expect((await A.put('/telephony/ivr', ivrWith(doc!.id))).status).toBe(400);
    const audio = await mk('welcome.mp3', 'audio/mpeg');
    const ok = await A.put('/telephony/ivr', ivrWith(audio!.id));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const rec = ok.body.data.config.keys[0].message.recording;
    expect(rec).toMatchObject({ name: 'welcome.mp3', fileId: audio!.id });
    expect(typeof rec.uploadedAt).toBe('string');
  });
});

describe('Facebook sign-in', () => {
  it('says what to configure when Meta is not set up, and refuses to start', async () => {
    const s = await A.get('/channels/meta/oauth/status');
    expect(s.status).toBe(200);
    expect(s.body.data).toMatchObject({ configured: false, needs: ['META_APP_ID', 'META_APP_SECRET'] });
    const start = await A.get('/channels/meta/oauth/start?kind=WHATSAPP');
    expect(start.status).toBe(422);
    expect(JSON.stringify(start.body)).toContain('META_APP_ID');
  });

  it('sends the browser back with a message when the callback has no valid state', async () => {
    const r = await request(app.getHttpServer()).get('/api/v1/channels/meta/oauth/callback?code=x&state=bad');
    expect(r.status).toBe(302);
    expect(r.headers.location).toContain('metaError=');
  });
});

describe('frame origins for web-hosted pages', () => {
  it('returns the workspace embed allowlist by slug, and nothing for an unknown workspace or survey link', async () => {
    expect((await A.patch('/workspace', { embedAllowlist: ['https://intranet.example.com'] })).status).toBe(200);
    const r = await request(app.getHttpServer()).get(`/api/v1/public/frame-origins/tenant/${t.slug}`);
    expect(r.body.data.origins).toEqual(['https://intranet.example.com']);
    expect((await request(app.getHttpServer()).get('/api/v1/public/frame-origins/tenant/no-such-workspace')).body.data.origins).toEqual([]);
    expect((await request(app.getHttpServer()).get('/api/v1/public/frame-origins/survey/not-a-token')).body.data.origins).toEqual([]);
  });
});

describe('schedule adherence port', () => {
  it('reports the scoring as not connected while no WFM system is configured', async () => {
    const r = await A.get('/call-centre/scoring');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.adherence).toBe('unavailable');
  });
});
