import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import JSZip from 'jszip';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, row, rows } from '../src/core/db/db.service';
import { MaintenanceService } from '../src/core/maintenance/maintenance.service';
import { systemContext } from '../src/core/request-context/request-context';
import { CONSENT_PORT, type ConsentPort } from '../src/modules/consent/consent.port';
import { ConsentService } from '../src/modules/consent/consent.service';
import { RetentionService } from '../src/modules/compliance/retention.service';
import { FilesService } from '../src/modules/files/files.service';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let dbs: DbService;
let consent: ConsentService;
const sys = () => systemContext(t.tenantId);
const sqlRun = <T>(fn: (tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0]) => Promise<T>) => dbs.withTenantTx(sys(), fn);

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  consent = app.get(ConsentService);
  t = await signup(app);
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

let n = 0;
async function person(extra: Record<string, unknown> = {}): Promise<string> {
  n++;
  const res = await A.post('/records/person', {
    name: { firstName: 'Ada', lastName: `Obi${n}` },
    emails: { primaryEmail: `ada${n}-${randomUUID().slice(0, 6)}@example.com`, additionalEmails: [] },
    phones: { primaryPhoneNumber: `0803${String(1000000 + n).slice(-7)}`, primaryPhoneCountryCode: 'NG', primaryPhoneCallingCode: '+234', additionalPhones: [] },
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.id as string;
}
const decide = (personId: string, channel: string, purpose: string, extra: Record<string, unknown> = {}) => A.post('/consent/check', { personId, channel, purpose, ...extra });
// Noon UTC is inside the default window in Lagos, Nairobi, Johannesburg and Accra.
const NOON = new Date('2026-06-10T12:00:00Z');

describe('consent ledger and canContact', () => {
  it('binds CONSENT_PORT to the consent service', () => {
    const port = app.get<ConsentPort>(CONSENT_PORT);
    expect(typeof port.canContact).toBe('function');
    expect(port).toBe(consent);
  });

  it('opt-in mode: marketing needs consent, service messages do not', async () => {
    const p = await person();
    const m = await decide(p, 'EMAIL', 'marketing');
    expect(m.body.data).toMatchObject({ allowed: false, reason: 'no_consent' });
    expect((await decide(p, 'EMAIL', 'service')).body.data).toMatchObject({ allowed: true, reason: 'allowed' });
    expect((await decide(p, 'EMAIL', 'transactional')).body.data.allowed).toBe(true);
  });

  it('records grants with evidence, honours withdrawal, and keeps the history', async () => {
    const p = await person();
    const g = await A.post(`/consent/people/${p}/grant`, { purpose: 'marketing', channel: 'EMAIL', source: 'web-form', textVersion: 'v3', evidence: { page: '/signup' } });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    expect((await decide(p, 'EMAIL', 'marketing')).body.data.allowed).toBe(true);
    expect((await decide(p, 'SMS', 'marketing')).body.data.reason).toBe('no_consent'); // per channel
    await A.post(`/consent/people/${p}/grant`, { purpose: 'marketing', channel: 'ALL' });
    expect((await decide(p, 'SMS', 'marketing', { at: NOON })).body.data.reason).not.toBe('no_consent');
    const w = await A.post(`/consent/people/${p}/withdraw`, { purpose: 'marketing', channel: 'EMAIL' });
    expect(w.status).toBe(201);
    expect((await decide(p, 'EMAIL', 'marketing')).body.data).toMatchObject({ allowed: false, reason: 'consent_withdrawn' });
    const view = await A.get(`/consent/people/${p}`);
    expect(view.body.data.ledger.length).toBe(3);
    const grant = view.body.data.ledger.find((e: { source: string }) => e.source === 'web-form');
    expect(grant).toMatchObject({ lawfulBasis: 'CONSENT', status: 'GRANTED', textVersion: 'v3', evidence: { page: '/signup' } });
    expect(grant.ipAddress).toBeTruthy();
    expect(view.body.data.standing.find((s: { channel: string }) => s.channel === 'EMAIL').status).toBe('WITHDRAWN');
  });

  it('expired consent no longer counts, and non-consent bases do not satisfy marketing', async () => {
    const p = await person();
    await A.post(`/consent/people/${p}/grant`, { purpose: 'marketing', channel: 'EMAIL', expiresAt: '2020-01-01T00:00:00Z' });
    expect((await decide(p, 'EMAIL', 'marketing')).body.data.reason).toBe('consent_expired');
    const p2 = await person();
    await A.post(`/consent/people/${p2}/grant`, { purpose: 'marketing', channel: 'EMAIL', lawfulBasis: 'LEGITIMATE_INTEREST' });
    expect((await decide(p2, 'EMAIL', 'marketing')).body.data.reason).toBe('no_consent');
  });

  it('opt-in mode off (opt-out regime) allows marketing until withdrawal; only admins change settings', async () => {
    const member = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    expect((await api(app, member.token, t.slug).raw('put', '/consent/settings').send({ optInMode: false })).status).toBe(403);
    const p = await person();
    expect((await A.raw('put', '/consent/settings').send({ optInMode: false })).status).toBe(200);
    expect((await decide(p, 'EMAIL', 'marketing')).body.data.allowed).toBe(true);
    await A.post(`/consent/people/${p}/withdraw`, { purpose: 'marketing', channel: 'ALL' });
    expect((await decide(p, 'EMAIL', 'marketing')).body.data.reason).toBe('consent_withdrawn');
    await A.raw('put', '/consent/settings').send({ optInMode: true });
    expect((await A.get('/consent/settings')).body.data.optInMode).toBe(true);
  });

  it('communication preferences switch a channel off for non-transactional contact', async () => {
    const p = await person();
    const r = await A.raw('put', `/consent/people/${p}/preferences`).send({ SMS: false });
    expect(r.body.data).toMatchObject({ SMS: false, EMAIL: true });
    expect((await decide(p, 'SMS', 'service')).body.data.reason).toBe('channel_disabled');
    expect((await decide(p, 'SMS', 'transactional')).body.data.reason).not.toBe('channel_disabled');
    expect((await A.raw('put', `/consent/people/${p}/preferences`).send({ FAX: true })).status).toBe(400);
  });

  it('DND: tenant list, any number format, CSV import with invalid rows, transactional exempt', async () => {
    const p = await person({ phones: { primaryPhoneNumber: '0805 555 0101', primaryPhoneCountryCode: 'NG', primaryPhoneCallingCode: '+234', additionalPhones: [] } });
    expect((await consent.canContact(p, 'SMS', 'service', { ctx: sys(), at: NOON })).allowed).toBe(true);
    const add = await A.post('/consent/dnd', { numbers: ['+234 805-555-0101', 'nonsense'], reason: 'asked' });
    expect(add.body.data).toMatchObject({ added: 1, invalid: [{ line: 2, value: 'nonsense' }] });
    const d = await decide(p, 'SMS', 'service');
    expect(d.body.data).toMatchObject({ allowed: false, reason: 'dnd', address: '+2348055550101' });
    expect((await consent.canContact(p, 'VOICE', 'marketing', { ctx: sys(), at: NOON })).reason).not.toBe('allowed');
    expect((await consent.canContact(p, 'SMS', 'transactional', { ctx: sys(), at: NOON })).allowed).toBe(true);
    expect((await consent.canContact(p, 'EMAIL', 'service', { ctx: sys(), at: NOON })).allowed).toBe(true); // DND is a phone-channel rule
    expect(await consent.isDnd('08055550101', { ctx: sys() })).toBe(true);

    const csv = 'msisdn\n08061110001\n+2348061110002\n08061110001\nbad\n';
    const imp = await A.post('/consent/dnd/import', { csv, source: 'NCC' });
    expect(imp.body.data).toMatchObject({ total: 4, added: 2, invalid: [{ line: 5, value: 'bad' }] });
    const again = await A.post('/consent/dnd/import', { csv, source: 'NCC' });
    expect(again.body.data).toMatchObject({ added: 0, updated: 2 });
    const list = await A.get('/consent/dnd?source=NCC');
    expect(list.body.totalCount).toBe(2);
    expect(list.body.data.map((e: { e164: string }) => e.e164).sort()).toEqual(['+2348061110001', '+2348061110002']);
    // the registry API is a stub
    expect((await A.post('/consent/dnd/sync-registry')).status).toBe(422);
    // removal lifts the block
    const entry = (await A.get('/consent/dnd?search=8055550101')).body.data[0];
    expect((await A.delete(`/consent/dnd/${entry.id}`)).status).toBe(204);
    expect((await consent.canContact(p, 'SMS', 'service', { ctx: sys(), at: NOON })).allowed).toBe(true);
  });

  it('generic writes to the DND list are normalised to E.164', async () => {
    const ok = await A.post('/records/dndEntry', { e164: '0803 222 3333', source: 'CUSTOMER_REQUEST' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.data.e164).toBe('+2348032223333');
    expect((await A.post('/records/dndEntry', { e164: 'abc' })).status).toBe(422);
  });

  it('quiet hours: default 08:00-20:00 local, tenant overrides, retryAt', async () => {
    const p = await person();
    const night = new Date('2026-06-10T22:30:00Z'); // 23:30 in Lagos
    const d = await consent.canContact(p, 'SMS', 'service', { ctx: sys(), at: night });
    expect(d).toMatchObject({ allowed: false, reason: 'quiet_hours', retryAt: '2026-06-11T07:00:00.000Z' });
    expect((await consent.canContact(p, 'SMS', 'transactional', { ctx: sys(), at: night })).allowed).toBe(true);
    expect((await consent.canContact(p, 'EMAIL', 'service', { ctx: sys(), at: night })).allowed).toBe(true);
    const q = await consent.quietHours('+254712345678', { ctx: sys(), at: new Date('2026-06-10T04:00:00Z') });
    expect(q).toMatchObject({ inQuietHours: true, window: { timeZone: 'Africa/Nairobi', start: '08:00', end: '20:00' } });
    expect((await A.raw('put', '/consent/settings').send({ quietHours: { NG: { start: '10:00', end: '18:00' } } })).status).toBe(200);
    const early = await consent.canContact(p, 'SMS', 'service', { ctx: sys(), at: new Date('2026-06-10T08:30:00Z') }); // 09:30 Lagos
    expect(early.reason).toBe('quiet_hours');
    expect((await A.raw('put', '/consent/settings').send({ quietHours: { NG: { start: '25:00' } } })).status).toBe(400);
    await A.raw('put', '/consent/settings').send({ quietHours: {} });
  });

  it('respects email suppression (transactional only bypasses unsubscribes)', async () => {
    const email = `sup-${randomUUID().slice(0, 6)}@example.com`;
    const p = await person({ emails: { primaryEmail: email, additionalEmails: [] } });
    await sqlRun((tx) => tx.execute(sql`insert into email_suppression (tenant_id, email, reason) values (${t.tenantId}, ${email}, 'unsubscribe')`));
    expect((await decide(p, 'EMAIL', 'service')).body.data.reason).toBe('suppressed');
    expect((await decide(p, 'EMAIL', 'transactional')).body.data.allowed).toBe(true);
    await sqlRun((tx) => tx.execute(sql`update email_suppression set reason = 'bounce' where email = ${email}`));
    expect((await decide(p, 'EMAIL', 'transactional')).body.data.reason).toBe('suppressed');
  });

  it('fails closed: unknown person, no address, broken channel', async () => {
    expect((await decide(randomUUID(), 'EMAIL', 'service')).status).toBe(404);
    const bare = await A.post('/records/person', { name: { firstName: 'No', lastName: 'Address' } });
    const d = await decide(bare.body.data.id, 'SMS', 'service');
    expect(d.body.data).toMatchObject({ allowed: false, reason: 'no_address' });
    expect((await consent.canContact(bare.body.data.id, 'FAX' as never, 'service', { ctx: sys() })).allowed).toBe(false);
    await expect(consent.canContact('x', 'SMS', 'service')).resolves.toMatchObject({ allowed: false }); // no tenant context at all
  });
});

describe('field-level encryption', () => {
  it('encrypts new writes, backfills old values, filters by equality, audits reads', async () => {
    const before = await person({ jobTitle: 'Plaintext Manager' });
    const enc = await A.raw('put', '/compliance/encrypted-fields/person/jobTitle').send({ encrypted: true });
    expect(enc.status, JSON.stringify(enc.body)).toBe(200);
    expect(enc.body.data.rewritten).toBeGreaterThanOrEqual(1);

    const raw = async (id: string) => sqlRun((tx) => row<{ job_title: string }>(tx, sql`select job_title from person where id = ${id}`));
    expect((await raw(before))!.job_title.startsWith('kenc1.')).toBe(true);
    expect((await A.get(`/records/person/${before}`)).body.data.jobTitle).toBe('Plaintext Manager');

    const secret = 'Chief Secret Officer';
    const created = await A.post('/records/person', { name: { firstName: 'Sec', lastName: 'Ret' }, jobTitle: secret });
    expect(created.body.data.jobTitle).toBe(secret);
    const stored = (await raw(created.body.data.id))!.job_title;
    expect(stored.startsWith('kenc1.')).toBe(true);
    expect(stored).not.toContain('Secret');

    // equality works through the blind index; patterns and sorts are refused
    const eq = await A.post('/records/person/query', { filter: { jobTitle: { eq: secret } } });
    expect(eq.body.data.map((r: { id: string }) => r.id)).toEqual([created.body.data.id]);
    const inn = await A.post('/records/person/query', { filter: { jobTitle: { in: [secret, 'Plaintext Manager', 'nope'] } } });
    expect(inn.body.data).toHaveLength(2);
    const neq = await A.post('/records/person/query', { filter: { and: [{ jobTitle: { neq: secret } }, { name: { lastName: { eq: 'Ret' } } }] } });
    expect(neq.status).toBeLessThan(500);
    expect((await A.post('/records/person/query', { filter: { jobTitle: { contains: 'Secret' } } })).status).toBe(400);
    expect((await A.get('/records/person?sort=jobTitle:asc')).status).toBe(400);
    expect((await A.post('/records/person/aggregate', { groupBy: [{ field: 'jobTitle' }] })).status).toBe(400);

    // update re-encrypts and re-indexes
    expect((await A.patch(`/records/person/${created.body.data.id}`, { jobTitle: 'Renamed Officer' })).status).toBe(200);
    expect((await A.post('/records/person/query', { filter: { jobTitle: { eq: secret } } })).body.data).toHaveLength(0);
    expect((await A.post('/records/person/query', { filter: { jobTitle: { eq: 'Renamed Officer' } } })).body.data).toHaveLength(1);

    // every decrypt is an audit event
    await drainEvents(app);
    const ev = await sqlRun((tx) => rows(tx, sql`select 1 from outbox_event where type = 'sensitive_field.viewed' and record_id = ${created.body.data.id}`));
    expect(ev.length).toBeGreaterThanOrEqual(1);

    // the data key exists, wrapped (not raw)
    const key = await sqlRun((tx) => row<{ wrapped_key: string }>(tx, sql`select wrapped_key from tenant_data_key`));
    expect(key!.wrapped_key.startsWith('v1.')).toBe(true);
  });

  it('encrypts EMAILS fields and supports email equality filters', async () => {
    expect((await A.raw('put', '/compliance/encrypted-fields/person/emails').send({ encrypted: true })).status).toBe(200);
    const email = `hidden-${randomUUID().slice(0, 6)}@Example.com`;
    const id = await person({ emails: { primaryEmail: email, additionalEmails: ['second@example.com'] } });
    const raw = await sqlRun((tx) => row<{ emails: unknown }>(tx, sql`select emails from person where id = ${id}`));
    expect(typeof raw!.emails).toBe('string');
    expect(String(raw!.emails)).not.toContain('example');
    expect((await A.get(`/records/person/${id}`)).body.data.emails).toEqual({ primaryEmail: email, additionalEmails: ['second@example.com'] });
    for (const probe of [email.toLowerCase(), 'SECOND@example.com']) {
      const r = await A.post('/records/person/query', { filter: { 'emails.primaryEmail': { eq: probe } } });
      expect(r.status).toBe(200);
      expect(r.body.data.map((x: { id: string }) => x.id)).toContain(id);
    }
    // canContact still reads the encrypted addresses
    expect((await decide(id, 'EMAIL', 'service')).body.data).toMatchObject({ allowed: true, address: email.toLowerCase() });
  });

  it('refuses unsupported fields and turning encryption off restores plaintext', async () => {
    expect((await A.raw('put', '/compliance/encrypted-fields/company/employees').send({ encrypted: true })).status).toBe(400);
    expect((await A.raw('put', '/compliance/encrypted-fields/person/nope').send({ encrypted: true })).status).toBe(404);
    const list = await A.get('/compliance/encrypted-fields');
    expect(list.body.data.find((f: { object: string; field: string }) => f.object === 'person' && f.field === 'jobTitle').encrypted).toBe(true);
    const id = (await A.post('/records/person', { name: { firstName: 'T', lastName: 'Off' }, jobTitle: 'Temp' })).body.data.id;
    expect((await A.raw('put', '/compliance/encrypted-fields/person/jobTitle').send({ encrypted: false })).status).toBe(200);
    const raw = await sqlRun((tx) => row<{ job_title: string }>(tx, sql`select job_title from person where id = ${id}`));
    expect(raw!.job_title).toBe('Temp');
    expect((await A.get(`/records/person/${id}`)).body.data.jobTitle).toBe('Temp');
    const idx = await sqlRun((tx) => rows(tx, sql`select 1 from encrypted_field_index where field = 'jobTitle'`));
    expect(idx).toHaveLength(0);
    // turn it back on for the DSAR export test
    await A.raw('put', '/compliance/encrypted-fields/person/jobTitle').send({ encrypted: true });
  });

  it('non-admins cannot toggle encryption', async () => {
    const member = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    expect((await api(app, member.token, t.slug).raw('put', '/compliance/encrypted-fields/person/city').send({ encrypted: true })).status).toBe(403);
  });
});

describe('legal holds', () => {
  it('blocks record deletion until released, with an audit trail', async () => {
    const co = (await A.post('/records/company', { name: 'Held Co' })).body.data.id as string;
    const hold = await A.post('/compliance/legal-holds', { name: 'Litigation 7', scopeType: 'RECORD', targetObject: 'company', targetId: co, reason: 'court order' });
    expect(hold.status, JSON.stringify(hold.body)).toBe(201);
    const del = await A.delete(`/records/company/${co}`);
    expect(del.status).toBe(422);
    expect(JSON.stringify(del.body)).toContain('legal hold');
    expect((await A.delete(`/records/company/${co}?hard=true`)).status).toBe(422);
    expect((await A.delete(`/records/legalHold/${hold.body.data.id}`)).status).toBe(422); // cannot delete a hold, only release
    expect((await A.post(`/compliance/legal-holds/${hold.body.data.id}/release`, { reason: '' })).status).toBe(400);
    const rel = await A.post(`/compliance/legal-holds/${hold.body.data.id}/release`, { reason: 'settled' });
    expect(rel.body.data).toMatchObject({ status: 'RELEASED', releaseReason: 'settled' });
    expect((await A.post(`/compliance/legal-holds/${hold.body.data.id}/release`, { reason: 'again' })).status).toBe(409);
    expect((await A.delete(`/records/company/${co}`)).status).toBe(204);
    const events = await A.get(`/compliance/legal-holds/${hold.body.data.id}/events`);
    expect(events.body.data.map((e: { action: string }) => e.action)).toEqual(['placed', 'delete_blocked', 'delete_blocked', 'released']);
  });

  it('person and programme holds cover linked and programme records; only admins manage holds', async () => {
    const p = await person();
    const note = (await A.post('/records/note', { title: 'About the person' })).body.data.id as string;
    await A.post('/records/noteTarget', { noteId: note, targetObject: 'person', targetId: p });
    const ph = await A.post('/compliance/legal-holds', { name: 'Person hold', scopeType: 'PERSON', targetId: p });
    expect((await A.delete(`/records/person/${p}`)).status).toBe(422);
    expect((await A.delete(`/records/note/${note}`)).status).toBe(422); // linked records are covered
    await A.post(`/compliance/legal-holds/${ph.body.data.id}/release`, { reason: 'done' });
    expect((await A.delete(`/records/note/${note}`)).status).toBe(204);

    const co = (await A.post('/records/company', { name: 'Prog Co' })).body.data.id as string;
    const gh = await A.post('/compliance/legal-holds', { name: 'Programme hold', scopeType: 'PROGRAMME', programmeId: t.programmeId });
    expect(gh.status, JSON.stringify(gh.body)).toBe(201);
    expect((await A.delete(`/records/company/${co}`)).status).toBe(422);
    await A.post(`/compliance/legal-holds/${gh.body.data.id}/release`, { reason: 'done' });
    expect((await A.delete(`/records/company/${co}`)).status).toBe(204);

    const member = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    expect((await api(app, member.token, t.slug).post('/compliance/legal-holds', { name: 'x', scopeType: 'PERSON', targetId: p })).status).toBe(403);
    expect((await A.post('/compliance/legal-holds', { name: 'x', scopeType: 'PERSON', targetId: randomUUID() })).status).toBe(404);
    expect((await A.post('/compliance/legal-holds', { name: 'x', scopeType: 'RECORD', targetId: p })).status).toBe(400);
  });

  it('keeps held records in the trash when the trash purge runs', async () => {
    const keep = (await A.post('/records/company', { name: 'Trash held' })).body.data.id as string;
    const lose = (await A.post('/records/company', { name: 'Trash free' })).body.data.id as string;
    await A.delete(`/records/company/${keep}`);
    await A.delete(`/records/company/${lose}`);
    await sqlRun(async (tx) => {
      await tx.execute(sql`update company set deleted_at = now() - interval '60 days' where id in (${keep}, ${lose})`);
      // placed after trashing (the API cannot resolve a trashed record), so insert the hold row directly
      await tx.execute(sql`insert into legal_hold (tenant_id, name, scope_type, target_object, target_id, status) values (${t.tenantId}, 'late hold', 'RECORD', 'company', ${keep}, 'ACTIVE')`);
    });
    await app.get(MaintenanceService).purgeTrash({ tenantId: t.tenantId });
    const left = await sqlRun((tx) => rows<{ id: string }>(tx, sql`select id from company where id in (${keep}, ${lose})`));
    expect(left.map((r) => r.id)).toEqual([keep]);
  });
});

describe('retention', () => {
  const backdate = (table: string, ids: string[], days = 400) =>
    sqlRun((tx) => tx.execute(sql`update ${sql.identifier(table)} set created_at = now() - make_interval(days => ${days}) where id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`));
  const mkNote = async (title: string) => (await A.post('/records/note', { title })).body.data.id as string;

  it('previews, then purges eligible records, skipping legal holds, and issues a verifiable certificate', async () => {
    const [old1, old2, held, fresh] = [await mkNote('ret-old-1'), await mkNote('ret-old-2'), await mkNote('ret-held'), await mkNote('ret-fresh')];
    await backdate('note', [old1, old2, held]);
    await A.post('/compliance/legal-holds', { name: 'Keep note', scopeType: 'RECORD', targetObject: 'note', targetId: held });
    const pol = await A.post('/records/retentionPolicy', { name: 'Old notes', objectApiName: 'note', ageField: 'createdAt', ageDays: 365, action: 'DELETE', criteria: { title: { startsWith: 'ret-' } } });
    expect(pol.status, JSON.stringify(pol.body)).toBe(201);

    const dry = (await A.post(`/compliance/retention/policies/${pol.body.data.id}/run`, {})).body.data;
    expect(dry).toMatchObject({ dryRun: true, matched: 3, heldCount: 1, eligible: 2, deleted: 0, certificateId: null });
    expect(dry.held[0].id).toBe(held);
    expect((await A.get(`/records/note/${old1}`)).status).toBe(200); // a dry run changes nothing

    const live = (await A.post(`/compliance/retention/policies/${pol.body.data.id}/run`, { dryRun: false })).body.data;
    expect(live).toMatchObject({ deleted: 2, failed: 0, heldCount: 1 });
    expect((await A.get(`/records/note/${old1}`)).status).toBe(404);
    expect((await A.get(`/records/note/${held}`)).status).toBe(200);
    expect((await A.get(`/records/note/${fresh}`)).status).toBe(200);

    const cert = (await A.get(`/compliance/certificates/${live.certificateId}`)).body.data;
    expect(cert).toMatchObject({ kind: 'retention_purge', valid: true });
    expect(cert.body).toMatchObject({ processed: 2, skippedByLegalHold: 1 });
    expect(cert.body.recordIds.sort()).toEqual([old1, old2].sort());
    // tampering is detected
    await sqlRun((tx) => tx.execute(sql`update purge_certificate set body = jsonb_set(body, '{processed}', '99') where id = ${live.certificateId}`));
    expect((await A.get(`/compliance/certificates/${live.certificateId}`)).body.data.valid).toBe(false);
  });

  it('anonymises once per record and validates policies', async () => {
    const ids = [await person({ city: 'Stale' }), await person({ city: 'Stale' }), await person({ city: 'Keep' })];
    await backdate('person', ids);
    await A.post('/compliance/legal-holds', { name: 'Hold p2', scopeType: 'PERSON', targetId: ids[1] });
    const pol = await A.post('/records/retentionPolicy', {
      name: 'Anon stale', objectApiName: 'person', ageField: 'createdAt', ageDays: 365, action: 'ANONYMISE', criteria: { city: { eq: 'Stale' } }, anonymiseFields: ['emails', 'phones', 'city'],
    });
    expect(pol.status, JSON.stringify(pol.body)).toBe(201);
    const run1 = (await A.post(`/compliance/retention/policies/${pol.body.data.id}/run`, { dryRun: false })).body.data;
    expect(run1).toMatchObject({ anonymised: 1, heldCount: 1 });
    const p0 = (await A.get(`/records/person/${ids[0]}`)).body.data;
    expect(p0).toMatchObject({ emails: null, phones: null, city: null });
    expect((await A.get(`/records/person/${ids[1]}`)).body.data.emails).not.toBeNull(); // held
    expect((await A.get(`/records/person/${ids[2]}`)).body.data.city).toBe('Keep');
    // the anonymised person no longer matches the criteria; a second run finds only the held one
    const run2 = (await A.post(`/compliance/retention/policies/${pol.body.data.id}/run`, { dryRun: false })).body.data;
    expect(run2).toMatchObject({ anonymised: 0, matched: 1, heldCount: 1 });

    expect((await A.post('/records/retentionPolicy', { name: 'bad', objectApiName: 'legalHold', ageField: 'createdAt', ageDays: 30, action: 'DELETE' })).status).toBe(422);
    expect((await A.post('/records/retentionPolicy', { name: 'bad', objectApiName: 'note', ageField: 'title', ageDays: 30, action: 'DELETE' })).status).toBe(422);
    expect((await A.post('/records/retentionPolicy', { name: 'bad', objectApiName: 'nothing', ageField: 'createdAt', ageDays: 30, action: 'DELETE' })).status).toBe(422);
  });

  it('the nightly job runs each tenant once a day', async () => {
    const id = await mkNote('nightly-old');
    await backdate('note', [id]);
    const pol = await A.post('/records/retentionPolicy', { name: 'Nightly', objectApiName: 'note', ageField: 'createdAt', ageDays: 365, action: 'DELETE', criteria: { title: { eq: 'nightly-old' } } });
    expect(pol.status).toBe(201);
    const svc = app.get(RetentionService);
    const when = new Date('2031-01-05T01:00:00Z');
    expect(await svc.runDue(when)).toBeGreaterThanOrEqual(1);
    expect((await A.get(`/records/note/${id}`)).status).toBe(404);
    const again = await svc.runDue(when);
    expect(again).toBe(0); // already ran that day for this tenant (other test tenants may add their own)
    const summary = await sqlRun((tx) => row<{ last_run_summary: { deleted: number } }>(tx, sql`select last_run_summary from retention_policy where id = ${pol.body.data.id}`));
    expect(summary!.last_run_summary.deleted).toBe(1);
  });
});

describe('DSAR', () => {
  it('sets the statutory due date from the regime and tracks the clock', async () => {
    const p = await person();
    const ndpa = (await A.post('/privacy/dsar', { type: 'ACCESS', personId: p, receivedAt: '2026-01-01T00:00:00Z' })).body.data;
    expect(ndpa.dueAt).toBe('2026-01-31T00:00:00.000Z');
    expect(ndpa).toMatchObject({ status: 'RECEIVED', identityStatus: 'PENDING', clock: 'overdue' });
    const ke = (await A.post('/privacy/dsar', { type: 'ERASURE', personId: p, regime: 'KENYA_DPA', receivedAt: '2026-01-01T00:00:00Z' })).body.data;
    expect(ke.dueAt).toBe('2026-01-15T00:00:00.000Z');
    await A.raw('put', '/consent/settings').send({ dsarDays: { 'POPIA.ACCESS': 10 } });
    const po = (await A.post('/privacy/dsar', { type: 'ACCESS', personId: p, regime: 'POPIA', receivedAt: '2026-01-01T00:00:00Z' })).body.data;
    expect(po.dueAt).toBe('2026-01-11T00:00:00.000Z');
    await A.raw('put', '/consent/settings').send({ dsarDays: {} });
    const overdue = await A.get('/privacy/dsar?overdue=true');
    expect(overdue.body.data.every((d: { clock: string }) => d.clock === 'overdue')).toBe(true);
    expect((await A.post('/privacy/dsar', { type: 'ACCESS', personId: randomUUID() })).status).toBe(404);
    const member = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    expect((await api(app, member.token, t.slug).get('/privacy/dsar')).status).toBe(403);
  });

  it('access: needs verified identity, then exports a ZIP of everything held', async () => {
    const p = await person({ jobTitle: 'Export Engineer', city: 'Kano' });
    await A.post(`/consent/people/${p}/grant`, { purpose: 'marketing', channel: 'EMAIL', source: 'form' });
    const note = (await A.post('/records/note', { title: 'Call notes' })).body.data.id as string;
    await A.post('/records/noteTarget', { noteId: note, targetObject: 'person', targetId: p });
    const opp = (await A.post('/records/opportunity', { name: 'Big deal', pointOfContactId: p })).body.data.id as string;
    await drainEvents(app); // timeline rows
    await sqlRun(async (tx) => {
      const thread = randomUUID();
      const msg = randomUUID();
      await tx.execute(sql`insert into message_thread (id, tenant_id, subject) values (${thread}, ${t.tenantId}, 'Hello')`);
      await tx.execute(sql`insert into message (id, tenant_id, thread_id, subject, body_text, from_email) values (${msg}, ${t.tenantId}, ${thread}, 'Hello', 'Dear Ada, your quote', 'sales@kasuwa.test')`);
      await tx.execute(sql`insert into message_participant (tenant_id, message_id, role, email, person_id) values (${t.tenantId}, ${msg}, 'to', 'ada@example.com', ${p})`);
    });
    const upload = await app.get(FilesService).upload(sys(), { name: 'contract.txt', mimeType: 'text/plain', data: Buffer.from('contract body 123'), target: { object: 'person', id: p } });

    const d = (await A.post('/privacy/dsar', { type: 'ACCESS', personId: p, requesterName: 'Ada' })).body.data;
    expect((await A.post(`/privacy/dsar/${d.id}/fulfil-access`)).status).toBe(409); // identity not verified
    expect((await A.post(`/privacy/dsar/${d.id}/identity`, { status: 'VERIFIED' })).body.data).toMatchObject({ identityStatus: 'VERIFIED', status: 'IN_PROGRESS' });
    expect((await A.post(`/privacy/dsar/${d.id}/fulfil-erasure`)).status).toBe(400); // wrong type
    const done = await A.post(`/privacy/dsar/${d.id}/fulfil-access`);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.data).toMatchObject({ status: 'COMPLETED' });
    expect(done.body.data.result.counts).toMatchObject({ notes: 1, opportunities: 1, messages: 1, attachments: 1 });

    const dl = await request(app.getHttpServer()).get(`/api/v1/privacy/dsar/${d.id}/export`).set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(dl.status).toBe(200);
    const zip = await JSZip.loadAsync(dl.body as Buffer);
    const names = Object.keys(zip.files);
    expect(names).toEqual(expect.arrayContaining(['person.json', 'consent.json', 'notes.json', 'opportunities.json', 'timeline.json', 'messages.json', 'attachments.json', 'manifest.json']));
    expect(names.some((x) => x.startsWith('files/') && x.endsWith('contract.txt'))).toBe(true);
    const personJson = JSON.parse(await zip.file('person.json')!.async('string'));
    expect(personJson).toMatchObject({ id: p, jobTitle: 'Export Engineer', city: 'Kano' }); // encrypted field arrives decrypted
    expect(JSON.parse(await zip.file('opportunities.json')!.async('string'))[0].id).toBe(opp);
    expect(JSON.parse(await zip.file('messages.json')!.async('string'))[0].body).toBe('Dear Ada, your quote');
    expect(JSON.parse(await zip.file('timeline.json')!.async('string')).length).toBeGreaterThanOrEqual(1);
    const fileEntry = names.find((x) => x.startsWith('files/') && x.endsWith('contract.txt'))!;
    expect(await zip.file(fileEntry)!.async('string')).toBe('contract body 123');
    expect(upload.id).toBeTruthy();
  }, 120_000);

  it('erasure: anonymises across objects, keeps what a hold protects, issues a certificate', async () => {
    const p = await person({ jobTitle: 'To Erase', city: 'Lagos' });
    await A.post(`/consent/people/${p}/grant`, { purpose: 'service', channel: 'EMAIL', source: 'form' });
    const solo = (await A.post('/records/note', { title: 'Only about the person' })).body.data.id as string;
    const shared = (await A.post('/records/note', { title: 'Shared note' })).body.data.id as string;
    const heldNote = (await A.post('/records/note', { title: 'Evidence' })).body.data.id as string;
    const co = (await A.post('/records/company', { name: 'Shared Co' })).body.data.id as string;
    for (const nid of [solo, shared, heldNote]) await A.post('/records/noteTarget', { noteId: nid, targetObject: 'person', targetId: p });
    await A.post('/records/noteTarget', { noteId: shared, targetObject: 'company', targetId: co });
    const opp = (await A.post('/records/opportunity', { name: 'Keep the deal', pointOfContactId: p })).body.data.id as string;
    await A.post('/compliance/legal-holds', { name: 'Evidence hold', scopeType: 'RECORD', targetObject: 'note', targetId: heldNote });
    await drainEvents(app);
    await sqlRun(async (tx) => {
      const thread = randomUUID();
      const msg = randomUUID();
      await tx.execute(sql`insert into message_thread (id, tenant_id) values (${thread}, ${t.tenantId})`);
      await tx.execute(sql`insert into message (id, tenant_id, thread_id, subject, body_text, from_email) values (${msg}, ${t.tenantId}, ${thread}, 'Secret', 'private body', 'ada@example.com')`);
      await tx.execute(sql`insert into message_participant (tenant_id, message_id, role, email, person_id) values (${t.tenantId}, ${msg}, 'from', 'ada@example.com', ${p})`);
    });
    const up = await app.get(FilesService).upload(sys(), { name: 'id.txt', mimeType: 'text/plain', data: Buffer.from('x'), target: { object: 'person', id: p } });

    const d = (await A.post('/privacy/dsar', { type: 'ERASURE', personId: p })).body.data;
    expect((await A.post(`/privacy/dsar/${d.id}/fulfil-erasure`)).status).toBe(409); // identity first
    await A.post(`/privacy/dsar/${d.id}/identity`, { status: 'VERIFIED' });
    const done = await A.post(`/privacy/dsar/${d.id}/fulfil-erasure`, {});
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const { report, certificateId } = done.body.data;
    expect(report.retained).toEqual([expect.objectContaining({ object: 'note', id: heldNote })]);
    expect(report.erased).toMatchObject({ note: 2, person: 1, message: 1, attachment: 1, opportunityLink: 1 });

    const person0 = (await A.get(`/records/person/${p}`)).body.data;
    expect(person0).toMatchObject({ emails: null, phones: null, jobTitle: null, city: null, name: { firstName: 'REDACTED' } });
    expect((await A.get(`/records/note/${solo}`)).status).toBe(404);
    expect((await A.get(`/records/note/${shared}`)).status).toBe(200); // still linked to the company
    expect((await A.get(`/records/note/${heldNote}`)).status).toBe(200);
    expect((await A.get(`/records/opportunity/${opp}`)).body.data.pointOfContactId).toBeNull();
    const links = await sqlRun((tx) => rows(tx, sql`select 1 from note_target where target_object = 'person' and target_id = ${p} and note_id = ${shared}`));
    expect(links).toHaveLength(0);
    const msg = await sqlRun((tx) => row<{ body_text: string | null; subject: string; from_email: string | null }>(tx, sql`select m.body_text, m.subject, m.from_email from message m join message_participant p on p.message_id = m.id where p.email = 'erased@invalid'`));
    expect(msg).toMatchObject({ body_text: null, subject: '[erased]', from_email: null });
    const tl = await sqlRun((tx) => rows(tx, sql`select 1 from timeline_activity where target_object = 'person' and target_id = ${p}`));
    expect(tl).toHaveLength(0);
    const cr = await sqlRun((tx) => row<{ ip_address: string | null; evidence: unknown; purpose: string }>(tx, sql`select ip_address, evidence, purpose from consent_record where person_id = ${p}`));
    expect(cr).toMatchObject({ ip_address: null, evidence: null, purpose: 'service' });
    const blind = await sqlRun((tx) => rows(tx, sql`select 1 from encrypted_field_index where record_id = ${p}`));
    expect(blind).toHaveLength(0);
    const file = await sqlRun((tx) => row<{ deleted_at: string | null }>(tx, sql`select deleted_at from stored_file where id = ${up.id}`));
    expect(file!.deleted_at).not.toBeNull();
    // the erased person can never be contacted
    expect((await consent.canContact(p, 'EMAIL', 'service', { ctx: sys() })).allowed).toBe(false);

    const cert = (await A.get(`/compliance/certificates/${certificateId}`)).body.data;
    expect(cert).toMatchObject({ kind: 'dsar_erasure', valid: true });
    expect(cert.body.retained).toHaveLength(1);
    expect(JSON.stringify(cert.body)).not.toContain(p); // only a hash of the person id
    expect((await A.get(`/privacy/dsar/${d.id}`)).body.data).toMatchObject({ status: 'COMPLETED', certificateId });
  }, 120_000);

  it('erasure is refused while a legal hold covers the person, and runs after release', async () => {
    const p = await person({ city: 'Abuja' });
    const hold = await A.post('/compliance/legal-holds', { name: 'Investigation', scopeType: 'PERSON', targetId: p });
    const d = (await A.post('/privacy/dsar', { type: 'ERASURE', personId: p })).body.data;
    await A.post(`/privacy/dsar/${d.id}/identity`, { status: 'VERIFIED' });
    const blocked = await A.post(`/privacy/dsar/${d.id}/fulfil-erasure`);
    expect(blocked.status).toBe(409);
    expect(JSON.stringify(blocked.body)).toContain('legal hold');
    expect((await A.get(`/records/person/${p}`)).body.data.city).toBe('Abuja');
    expect((await A.get(`/privacy/dsar/${d.id}`)).body.data).toMatchObject({ status: 'IN_PROGRESS', result: { blockedByLegalHold: [hold.body.data.id] } });
    await A.post(`/compliance/legal-holds/${hold.body.data.id}/release`, { reason: 'closed' });
    const ok = await A.post(`/privacy/dsar/${d.id}/fulfil-erasure`, { mode: 'delete' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await A.get(`/records/person/${p}`)).status).toBe(404);
  });

  it('a rejected request is closed', async () => {
    const p = await person();
    const d = (await A.post('/privacy/dsar', { type: 'ACCESS', personId: p })).body.data;
    expect((await A.post(`/privacy/dsar/${d.id}/reject`, { reason: '' })).status).toBe(400);
    expect((await A.post(`/privacy/dsar/${d.id}/reject`, { reason: 'Cannot verify identity' })).body.data.status).toBe('REJECTED');
    expect((await A.post(`/privacy/dsar/${d.id}/identity`, { status: 'VERIFIED' })).status).toBe(409);
  });
});

describe('registers and DPA generator', () => {
  it('manages the cross-border transfer register and sub-processors', async () => {
    const tr = await A.raw('put', '/compliance/registers/transfers').send({ destinationCountry: 'ZA', recipient: 'Cloud host', dataCategories: ['contact', 'billing, "special"'], purpose: 'Hosting', mechanism: 'CONTRACT_CLAUSES' });
    expect(tr.status, JSON.stringify(tr.body)).toBe(200);
    expect(tr.body.data.dataCategories).toEqual(['contact', 'billing, "special"']);
    expect((await A.raw('put', '/compliance/registers/transfers').send({ destinationCountry: 'ZA', recipient: 'x', mechanism: 'MAGIC' })).status).toBe(400);
    const upd = await A.raw('put', '/compliance/registers/transfers').send({ id: tr.body.data.id, destinationCountry: 'KE', recipient: 'Cloud host', mechanism: 'ADEQUACY' });
    expect(upd.body.data.destinationCountry).toBe('KE');
    expect((await A.get('/compliance/registers/transfers')).body.data).toHaveLength(1);
    expect((await A.delete(`/compliance/registers/transfers/${tr.body.data.id}`)).status).toBe(204);

    const sp = await A.raw('put', '/compliance/registers/sub-processors').send({ name: 'Mail provider', country: 'IE', dpaSigned: true, dataCategories: ['email'] });
    expect(sp.body.data).toMatchObject({ name: 'Mail provider', dpaSigned: true });
    expect((await A.get('/compliance/registers/sub-processors')).body.data).toHaveLength(1);
  });

  it('DPIA templates score risk', async () => {
    const tpls = (await A.get('/compliance/registers/dpia-templates')).body.data;
    expect(tpls.map((x: { id: string }) => x.id)).toEqual(['GENERAL', 'MARKETING_PROFILING', 'CROSS_BORDER']);
    const answers = Object.fromEntries(tpls[1].questions.map((q: { id: string }) => [q.id, 'No']));
    const r = await A.raw('put', '/compliance/registers/dpias').send({ title: 'Campaign DPIA', template: 'MARKETING_PROFILING', answers: { ...answers, sensitive: 'Yes', profiling: 'Yes' } });
    expect(r.body.data.riskLevel).toBe('HIGH');
    expect((await A.raw('put', '/compliance/registers/dpias').send({ title: 'x', template: 'NOPE' })).status).toBe(400);
  });

  it('generates a DPA per regime and records click-through acceptance once', async () => {
    const tpls = (await A.get('/compliance/registers/dpa-templates')).body.data;
    expect(tpls.map((x: { id: string }) => x.id).sort()).toEqual(['KENYA_DPA', 'NDPA', 'POPIA']);
    const g = await A.post('/compliance/registers/dpas', { template: 'POPIA', controller: 'Acme (Pty) Ltd', processor: 'Kasuwa' });
    expect(g.status).toBe(201);
    expect(g.body.data).toMatchObject({ template: 'POPIA', templateVersion: '2026.1', status: 'PENDING' });
    expect(g.body.data.body).toContain('Acme (Pty) Ltd');
    expect((await A.post(`/compliance/registers/dpas/${g.body.data.id}/accept`, { name: 'Jo', bodyHash: 'a'.repeat(64) })).status).toBe(409);
    const ok = await A.post(`/compliance/registers/dpas/${g.body.data.id}/accept`, { name: 'Jo Bloggs', bodyHash: g.body.data.bodyHash });
    expect(ok.body.data).toMatchObject({ status: 'ACCEPTED', acceptedName: 'Jo Bloggs' });
    expect(ok.body.data.acceptedAt).toBeTruthy();
    expect((await A.post(`/compliance/registers/dpas/${g.body.data.id}/accept`, { name: 'Jo', bodyHash: g.body.data.bodyHash })).status).toBe(409);
    expect((await A.post('/compliance/registers/dpas', { template: 'XX', controller: 'a', processor: 'b' })).status).toBe(400);
  });
});

describe('tenant isolation of compliance data', () => {
  it('another tenant sees none of this tenant\'s compliance rows', async () => {
    const other = await signup(app);
    const B = api(app, other.token, other.slug);
    for (const path of ['/consent/dnd', '/privacy/dsar', '/compliance/certificates', '/compliance/registers/transfers', '/compliance/registers/dpas', '/records/legalHold', '/records/consentRecord']) {
      const r = await B.get(path);
      expect(r.status, path).toBe(200);
      expect(r.body.data, path).toEqual([]);
    }
    expect((await B.get('/compliance/encrypted-fields')).body.data.find((f: { field: string; object: string }) => f.object === 'person' && f.field === 'jobTitle').encrypted).toBe(false);
  });
});
