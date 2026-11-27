import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DbService, row } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { AuditService } from '../../src/modules/audit/audit.service';
import { signDownload } from '../../src/modules/common/storage';
import * as portalPorts from '../../src/modules/portal/ports';
import { FakeTelephonyDriver } from '../../src/modules/telephony/drivers/fake.driver';
import { TELEPHONY_PROVIDERS, type TelephonyProvider } from '../../src/modules/telephony/provider';
import { addProgramme, api, rand, signup, startApp, type TestTenant } from '../helpers/app';
import { makeContact, makePortal, pget, portalUser, ppost } from '../w48-fixture';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let t: TestTenant;
let other: TestTenant;
let A: ReturnType<typeof api>;
let OA: ReturnType<typeof api>;
let dbs: DbService;
let fake: FakeTelephonyDriver;
let p1: string;
let p2: string;
let client: string;
let clientId: string;
let otherProgrammeCall = '';
let otherTenantCall = '';
const period = new Date().toISOString().slice(0, 7);
const tag = rand(3);

const tx = <T>(tenantId: string, fn: Parameters<DbService['withTenantTx']>[1]) => dbs.withTenantTx(systemContext(tenantId), fn) as Promise<T>;
const exec = (tenantId: string, text: ReturnType<typeof sql>) => tx(tenantId, (x) => x.execute(text));
const bin = (req: request.Test) => req.buffer(true).parse((res, cb) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});

type CallSeed = { tenantId: string; programmeId: string; direction?: string; answered?: boolean; talk?: number; handle?: number; wait?: number; disposition?: string; recording?: string; audio?: string; hold?: boolean };
let seq = 0;
async function seedCall(c: CallSeed): Promise<string> {
  const ext = c.recording ? `ext-${tag}-${c.recording}-${++seq}` : null;
  if (ext) fake.recordings.set(ext, Buffer.from(c.audio ?? `RIFF-${c.recording}`));
  const r = await tx<{ id: string }>(c.tenantId, (x) => row(x, sql`insert into call_record (tenant_id, programme_id, direction, status, started_at, answered_at, duration_seconds, talk_seconds, wait_seconds, disposition_label,
      recording_ref, external_call_id, provider, legal_hold) values (${c.tenantId}, ${c.programmeId}, ${c.direction ?? 'INBOUND'}, 'ENDED', now(), ${c.answered === false ? null : sql`now()`}, ${c.handle ?? 0}, ${c.talk ?? 0}, ${c.wait ?? 0},
      ${c.disposition ?? null}, ${c.recording ? `${c.recording}.wav` : null}, ${ext}, ${ext ? 'fake' : null}, ${c.hold ?? false}) returning id`));
  return r.id;
}

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  fake = (app.get(TELEPHONY_PROVIDERS) as Map<string, TelephonyProvider>).get('fake') as FakeTelephonyDriver;
  t = await signup(app, 'W7A Alpha');
  other = await signup(app, 'W7A Bravo');
  A = api(app, t.token, t.slug);
  OA = api(app, other.token, other.slug);
  p1 = t.programmeId;
  p2 = await addProgramme(app, t.tenantId, 'Second programme');
  expect((await A.post('/telephony/connections', { provider: 'fake', name: 'Fake', isDefault: true })).status).toBe(201);
  expect((await OA.post('/telephony/connections', { provider: 'fake', name: 'Fake', isDefault: true })).status).toBe(201);
  const portal = await makePortal(app, t, 'bpo');
  const c = await makeContact(app, t, 'wende');
  const u = await portalUser(app, t, portal, { email: c.email, roleKey: 'client_executive', programmeIds: [p1] });
  client = u.token;
  clientId = u.userId;

  // Programme 1: the client's own data.
  await seedCall({ tenantId: t.tenantId, programmeId: p1, direction: 'INBOUND', talk: 120, handle: 180, wait: 10, disposition: 'Resolved P1' });
  await seedCall({ tenantId: t.tenantId, programmeId: p1, direction: 'INBOUND', answered: false, disposition: 'Abandoned P1' });
  await seedCall({ tenantId: t.tenantId, programmeId: p1, direction: 'OUTBOUND', talk: 60, handle: 90, disposition: 'Resolved P1' });
  // Programme 2 of the same tenant, and another tenant: must never show up for the client.
  for (let i = 0; i < 5; i++) await seedCall({ tenantId: t.tenantId, programmeId: p2, direction: 'INBOUND', talk: 600, handle: 600, disposition: 'P2 ONLY' });
  await seedCall({ tenantId: other.tenantId, programmeId: other.programmeId, direction: 'INBOUND', talk: 999, handle: 999, disposition: 'OTHER TENANT' });
  await exec(t.tenantId, sql`insert into ticket (tenant_id, programme_id, subject, status, sla_breached) values (${t.tenantId}, ${p1}, 'P1 ticket', 'solved', false), (${t.tenantId}, ${p1}, 'P1 late', 'open', true), (${t.tenantId}, ${p2}, 'P2 ticket', 'open', true)`);

  // QA evaluations, one per programme.
  for (const [tenantId, programmeId, score] of [[t.tenantId, p1, 90], [t.tenantId, p2, 10]] as const) {
    const sc = await tx<{ id: string }>(tenantId, (x) => row(x, sql`insert into qa_scorecard (tenant_id, programme_id, name) values (${tenantId}, ${programmeId}, 'Card') returning id`));
    const call = await seedCall({ tenantId, programmeId, direction: 'INTERNAL' }); // not a customer contact: stays out of the volume figures
    await exec(tenantId, sql`insert into qa_evaluation (tenant_id, programme_id, call_id, scorecard_id, status, score, passed, submitted_at) values (${tenantId}, ${programmeId}, ${call}, ${sc.id}, 'SUBMITTED', ${score}, ${score >= 80}, now())`);
  }

  // Messages: two SMS to Nigeria for programme 1 (rate set), one WhatsApp with no rate, and programme 2 SMS that must not count.
  await exec(t.tenantId, sql`insert into broadcast_rate (tenant_id, channel, calling_code, amount_minor, currency) values (${t.tenantId}, 'sms', '234', 500, 'NGN')`);
  for (const [prog, channel, n] of [[p1, 'SMS', 2], [p1, 'WHATSAPP', 1], [p2, 'SMS', 7]] as const) {
    const conv = await tx<{ id: string }>(t.tenantId, (x) => row(x, sql`insert into conversation (tenant_id, programme_id, channel, contact_address) values (${t.tenantId}, ${prog}, ${channel}, '2348031112222') returning id`));
    for (let i = 0; i < n; i++) await exec(t.tenantId, sql`insert into chat_message (tenant_id, programme_id, conversation_id, direction, status) values (${t.tenantId}, ${prog}, ${conv.id}, 'OUT', 'SENT')`);
  }
});
afterAll(async () => { await app?.close(); });

const get = (path: string, token = client) => pget(app, token, `/portal/bpo/programmes/${p1}${path}`);

describe('reports', () => {
  it('lists reports for three recent periods with programme-scoped download links', async () => {
    const r = await get('/reports');
    expect(r.status).toBe(200);
    expect(r.body.meta.available).toBe(true);
    expect(r.body.data).toHaveLength(9);
    expect(r.body.data.every((x: { url: string }) => x.url.includes(`/programmes/${p1}/`))).toBe(true);
    expect(r.body.data.map((x: { kind: string }) => x.kind)).toEqual(expect.arrayContaining(['sla', 'qa', 'volumes']));
    expect(r.body.data[0]).toMatchObject({ period, name: 'SLA summary' });
  });

  it('generates the SLA report for the programme only', async () => {
    const r = await get(`/reports/sla/download?period=${period}&format=csv`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toContain(`sla-report-${period}.csv`);
    const csv = r.text;
    expect(csv).toContain('Tickets,Created,2,count');
    expect(csv).toContain('Tickets,Within SLA,50,percent');
    expect(csv).toContain('Calls,Inbound offered,2,count');
    expect(csv).toContain('Calls,Inbound answered,1,count');
    expect(csv).toContain('Calls,Answer rate,50,percent');
  });

  it('QA and volume reports exclude another programme and another tenant', async () => {
    const qa = (await get(`/reports/qa/download?period=${period}&format=csv`)).text;
    expect(qa).toContain('Programme,Evaluations,1,count');
    expect(qa).toContain('Programme,Average score,90,');
    const vol = (await get(`/reports/volumes/download?period=${period}&format=csv`)).text;
    expect(vol).toContain('Voice (inbound),Resolved P1,1');
    expect(vol).toContain('Voice (outbound),Resolved P1,1');
    expect(vol).toContain('Voice (inbound),Abandoned P1,1');
    expect(vol).toContain('Sms,Conversation open,1');
    expect(vol).not.toContain('P2 ONLY');
    expect(vol).not.toContain('OTHER TENANT');
  });

  it('serves a PDF through the document engine', async () => {
    const r = await bin(get(`/reports/volumes/download?period=${period}&format=pdf`));
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('application/pdf');
    expect((r.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('refuses other programmes, unknown kinds, bad periods and roles without report access', async () => {
    expect((await pget(app, client, `/portal/bpo/programmes/${p2}/reports/sla/download?period=${period}`)).status).toBe(404);
    expect((await pget(app, client, `/portal/bpo/programmes/${other.programmeId}/reports/sla/download?period=${period}`)).status).toBe(404);
    expect((await get(`/reports/payroll/download?period=${period}`)).status).toBe(404);
    expect((await get('/reports/sla/download?period=2026-13')).status).toBe(400);
    expect((await get('/reports/sla/download')).status).toBe(400);
    expect((await get(`/reports/sla/download?period=${period}&format=exe`)).status).toBe(400);
    expect((await pget(app, other.token, `/portal/bpo/programmes/${p1}/reports/sla/download?period=${period}`)).status).toBe(401); // a staff token is not a portal token
  });
});

describe('usage statement', () => {
  it('counts the programme usage, prices what has rate data and says unpriced for the rest', async () => {
    const r = await get(`/usage?period=${period}`);
    expect(r.status).toBe(200);
    const lines = r.body.data.lines as { label: string; quantity: number; unit: string; amountMinor: string | null; currencyCode: string | null }[];
    const line = (label: string) => lines.find((l) => l.label === label)!;
    expect(line('Handled calls (inbound)')).toMatchObject({ quantity: 1, amountMinor: null, currencyCode: null });
    expect(line('Handled calls (outbound)').quantity).toBe(1);
    expect(line('Talk time')).toMatchObject({ quantity: 3, unit: 'minutes', amountMinor: null });
    expect(line('Handle time').quantity).toBe(4.5);
    expect(line('SMS messages sent')).toMatchObject({ quantity: 2, amountMinor: '1000', currencyCode: 'NGN' });
    expect(line('WhatsApp messages sent')).toMatchObject({ quantity: 1, amountMinor: null }); // no WhatsApp rate: unpriced, not guessed
    expect(line('AI usage')).toMatchObject({ unit: 'tokens' });
    expect(lines.find((l) => l.label === 'Conversations (Sms)')!.quantity).toBe(1);
    expect(r.body.data.totalMinor).toBe('1000');
    expect(r.body.data.currencyCode).toBe('NGN');
  });

  it('other programmes and tenants do not leak in, and an empty month is zero', async () => {
    const empty = await get('/usage?period=2020-01');
    for (const l of empty.body.data.lines as { quantity: number }[]) expect(l.quantity).toBe(0);
    const now = (await get(`/usage?period=${period}`)).body.data.lines as { label: string; quantity: number }[];
    expect(now.find((l) => l.label === 'Talk time')!.quantity).toBeLessThan(10); // programme 2 holds 50 talk minutes, the other tenant 16
    expect(now.find((l) => l.label === 'SMS messages sent')!.quantity).toBe(2); // not the 7 sent for programme 2
    expect((await pget(app, client, `/portal/bpo/programmes/${p2}/usage?period=${period}`)).status).toBe(404);
  });
});

describe('script approval', () => {
  const portalScripts = async () => (await get('/scripts')).body.data as { id: string; name: string; version: string }[];
  const graph = { start: 'a', nodes: [{ id: 'a', type: 'say', text: 'Hello', next: 'b' }, { id: 'b', type: 'end', text: 'Bye' }] };
  let sid = '';
  let vid = '';
  let foreign = '';

  it('internal users send a version for approval; only that programme client sees it', async () => {
    sid = (await A.post('/scripts', { name: 'Greeting', programmeId: p1, description: 'Opening line' })).body.data.id;
    vid = (await A.post(`/scripts/${sid}/versions`, { graph })).body.data.id;
    foreign = (await A.post('/scripts', { name: 'Other programme script', programmeId: p2 })).body.data.id;
    await A.post(`/scripts/${foreign}/versions`, { graph });
    expect((await A.post(`/scripts/${foreign}/client-approval`, {})).status).toBe(200);
    expect(await portalScripts()).toEqual([]); // nothing requested for programme 1 yet

    const req = await A.post(`/scripts/${sid}/client-approval`, { versionId: vid });
    expect(req.status, JSON.stringify(req.body)).toBe(200);
    expect(req.body.data).toMatchObject({ status: 'pending', version: 1 });
    const pending = await portalScripts();
    expect(pending.map((s) => s.name)).toEqual(['Greeting']);
    expect(pending[0]).toMatchObject({ version: '1' });
    const noProgramme = (await A.post('/scripts', { name: 'No programme' })).body.data.id;
    expect((await A.post(`/scripts/${noProgramme}/client-approval`, {})).status).toBe(422);
  });

  it('cannot go live before the client approves', async () => {
    const pub = await A.post(`/scripts/versions/${vid}/publish`);
    expect(pub.status).toBe(409);
    expect(JSON.stringify(pub.body)).toContain('client has not approved');
  });

  it('a rejection needs a comment; another programme or tenant script is a 404', async () => {
    expect((await ppost(app, client, `/portal/bpo/programmes/${p1}/scripts/${sid}/decision`, { decision: 'rejected' })).status).toBe(422);
    expect((await ppost(app, client, `/portal/bpo/programmes/${p1}/scripts/${foreign}/decision`, { decision: 'approved' })).status).toBe(404);
    expect((await ppost(app, client, `/portal/bpo/programmes/${p2}/scripts/${foreign}/decision`, { decision: 'approved' })).status).toBe(404);
    const theirs = (await OA.post('/scripts', { name: 'Theirs', programmeId: other.programmeId })).body.data.id;
    expect((await ppost(app, client, `/portal/bpo/programmes/${p1}/scripts/${theirs}/decision`, { decision: 'approved' })).status).toBe(404);
    expect(await portalScripts()).toHaveLength(1);
  });

  it('the decision updates the script, is audited and shows to internal users; publish then works', async () => {
    const d = await ppost(app, client, `/portal/bpo/programmes/${p1}/scripts/${sid}/decision`, { decision: 'approved', comment: 'Tone is right' });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(await portalScripts()).toEqual([]);
    expect((await ppost(app, client, `/portal/bpo/programmes/${p1}/scripts/${sid}/decision`, { decision: 'rejected', comment: 'Changed my mind' })).status).toBe(404); // no longer pending

    const detail = (await A.get(`/scripts/${sid}`)).body.data;
    expect(detail.clientApproval).toMatchObject({ required: true, status: 'approved', version: 1, comment: 'Tone is right' });
    expect(detail.clientApproval.decidedAt).toBeTruthy();
    const listed = (await A.get('/scripts')).body.data.find((s: { id: string }) => s.id === sid);
    expect(listed.clientApproval.status).toBe('approved');

    const audit = await app.get(AuditService).query(t.tenantId, { type: 'script.client_decision', recordId: sid });
    expect(audit.data).toHaveLength(1);
    expect(audit.data[0]!.actor).toMatchObject({ type: 'portal_user', id: clientId });
    expect(audit.data[0]!.payload).toMatchObject({ decision: 'approved', comment: 'Tone is right', programmeId: p1 });

    expect((await A.post(`/scripts/versions/${vid}/publish`)).status).toBe(200);
  });

  it('a rejected version cannot be asked again; a new version can', async () => {
    const s2 = (await A.post('/scripts', { name: 'Retention offer', programmeId: p1 })).body.data.id;
    const v1 = (await A.post(`/scripts/${s2}/versions`, { graph })).body.data.id;
    await A.post(`/scripts/${s2}/client-approval`, {});
    expect((await ppost(app, client, `/portal/bpo/programmes/${p1}/scripts/${s2}/decision`, { decision: 'rejected', comment: 'Too pushy' })).status).toBe(201);
    expect((await A.get(`/scripts/${s2}`)).body.data.clientApproval).toMatchObject({ status: 'rejected', comment: 'Too pushy' });
    expect((await A.post(`/scripts/versions/${v1}/publish`)).status).toBe(409);
    expect((await A.post(`/scripts/${s2}/client-approval`, {})).status).toBe(409);
    await A.post(`/scripts/${s2}/versions`, { graph });
    expect((await A.post(`/scripts/${s2}/client-approval`, {})).body.data).toMatchObject({ status: 'pending', version: 2 });
    expect((await portalScripts()).map((s) => `${s.name}:${s.version}`)).toEqual(['Retention offer:2']);
    expect((await ppost(app, client, `/portal/bpo/programmes/${p1}/scripts/${s2}/decision`, { decision: 'approved' })).status).toBe(201);
  });

  it('removing the requirement withdraws a pending request', async () => {
    const s3 = (await A.post('/scripts', { name: 'Withdrawn', programmeId: p1 })).body.data.id;
    await A.post(`/scripts/${s3}/versions`, { graph });
    await A.post(`/scripts/${s3}/client-approval`, {});
    expect((await portalScripts()).map((s) => s.name)).toContain('Withdrawn');
    expect((await A.delete(`/scripts/${s3}/client-approval`)).status).toBe(200);
    expect((await portalScripts()).map((s) => s.name)).not.toContain('Withdrawn');
  });
});

describe('recording playback', () => {
  let callId = '';
  const urlFor = (id: string, token = client, pid = p1) => pget(app, token, `/portal/bpo/programmes/${pid}/recordings/${id}/url`);
  const fetchUrl = (url: string) => bin(request(app.getHttpServer()).get(url));

  beforeAll(async () => {
    callId = await seedCall({ tenantId: t.tenantId, programmeId: p1, recording: 'rec1', audio: 'RIFF-client-audio' });
    otherProgrammeCall = await seedCall({ tenantId: t.tenantId, programmeId: p2, recording: 'rec2' });
    otherTenantCall = await seedCall({ tenantId: other.tenantId, programmeId: other.programmeId, recording: 'rec3' });
  });

  it('issues a link that expires within five minutes and plays the audio without a session', async () => {
    const r = await urlFor(callId);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const url = r.body.data.url as string;
    const exp = Number(new URL(url, 'http://x').searchParams.get('exp'));
    expect(exp * 1000 - Date.now()).toBeLessThanOrEqual(300_000);
    expect(exp * 1000 - Date.now()).toBeGreaterThan(200_000);
    const audio = await fetchUrl(url);
    expect(audio.status).toBe(200);
    expect(audio.headers['cache-control']).toContain('no-store');
    expect((audio.body as Buffer).toString()).toBe('RIFF-client-audio');
  });

  it('audits both the link and the play', async () => {
    const issued = await app.get(AuditService).query(t.tenantId, { type: 'bpo.recording_url_issued', recordId: callId });
    const played = await app.get(AuditService).query(t.tenantId, { type: 'bpo.recording_played', recordId: callId });
    expect(issued.data.length).toBeGreaterThanOrEqual(1);
    expect(played.data.length).toBeGreaterThanOrEqual(1);
    expect(played.data[0]!.actor).toMatchObject({ type: 'portal_user', id: clientId });
  });

  it('refuses tampered, expired and re-targeted links', async () => {
    const url = (await urlFor(callId)).body.data.url as string;
    expect((await fetchUrl(url.replace(/sig=.{6}/, 'sig=AAAAAA'))).status).toBe(404);
    expect((await fetchUrl(url.replace(/exp=\d+/, `exp=${Math.floor(Date.now() / 1000) + 3600}`))).status).toBe(404);
    expect((await fetchUrl(url.replace(`/${p1}/`, `/${p2}/`))).status).toBe(404);
    expect((await fetchUrl(url.replace(`/${t.tenantId}/`, `/${other.tenantId}/`))).status).toBe(404);
    // a link whose lifetime has run out
    const { exp, sig } = signDownload(t.tenantId, `bpo-rec:${p1}:${callId}:${clientId}`, 300, Date.now() - 600_000);
    expect(exp * 1000).toBeLessThan(Date.now());
    expect((await fetchUrl(`/api/v1/portal/bpo/recordings/${t.tenantId}/${p1}/${callId}/${clientId}/audio?exp=${exp}&sig=${sig}`)).status).toBe(404);
    expect((await fetchUrl(`/api/v1/portal/bpo/recordings/${t.tenantId}/${p1}/${callId}/${clientId}/audio`)).status).toBe(404);
  });

  it('only issues links for recordings of the programme, never another programme or tenant', async () => {
    expect((await urlFor(otherProgrammeCall)).status).toBe(404);
    expect((await urlFor(otherTenantCall)).status).toBe(404);
    expect((await urlFor(otherProgrammeCall, client, p2)).status).toBe(404); // programme not granted
    expect((await urlFor('not-a-call')).status).toBe(404);
    // a link signed for programme 2's call cannot be presented under programme 1
    const forged = signDownload(t.tenantId, `bpo-rec:${p1}:${otherProgrammeCall}:${clientId}`, 300);
    expect((await fetchUrl(`/api/v1/portal/bpo/recordings/${t.tenantId}/${p1}/${otherProgrammeCall}/${clientId}/audio?exp=${forged.exp}&sig=${forged.sig}`)).status).toBe(404);
  });

  it('refuses a recording placed on legal hold after the link was issued', async () => {
    const held = await seedCall({ tenantId: t.tenantId, programmeId: p1, recording: 'rec1' });
    const url = (await urlFor(held)).body.data.url as string;
    await exec(t.tenantId, sql`update call_record set legal_hold = true where id = ${held}`);
    expect((await fetchUrl(url)).status).toBe(404);
    expect((await urlFor(held)).status).toBe(404);
  });

  it('lists only the programme recordings', async () => {
    const list = (await get('/recordings')).body.data as { id: string }[];
    expect(list.map((x) => x.id)).toContain(callId);
    expect(list.map((x) => x.id)).not.toContain(otherProgrammeCall);
    expect(list.map((x) => x.id)).not.toContain(otherTenantCall);
  });
});

describe('port inventory', () => {
  it('every BPO section is provided by the real adapter', () => {
    const port = app.get<portalPorts.BpoPortalPort>(portalPorts.BPO_PORTAL_PORT, { strict: false });
    for (const m of ['slaDashboard', 'reports', 'reportFile', 'tickets', 'usageStatement', 'pendingScripts', 'scriptDecided', 'recordings', 'recordingUrl', 'qaResults'] as const) expect(typeof port[m], m).toBe('function');
  });
});
