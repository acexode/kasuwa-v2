import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import JSZip from 'jszip';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DbService, row, rows } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { carryLeadConsentToPerson } from '../../src/modules/consent/carry-over';
import { ConsentService } from '../../src/modules/consent/consent.service';
import { api, rand, signup, startApp, type TestTenant } from '../helpers/app';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let dbs: DbService;
let consent: ConsentService;
const sys = () => systemContext(t.tenantId);
const tx = <T>(fn: Parameters<DbService['withTenantTx']>[1]) => dbs.withTenantTx(sys(), fn) as Promise<T>;
const pub = (path: string, body: object) => request(app.getHttpServer()).post(`/api/v1/public${path}`).send(body);
// Noon UTC is inside the default contact window in Lagos.
const NOON = new Date('2026-06-10T12:00:00Z');

const FIELDS = [
  { key: 'name', label: 'Full name', type: 'text', required: true, mapTo: 'fullName' },
  { key: 'email', label: 'Email', type: 'email', mapTo: 'email' },
  { key: 'phone', label: 'Phone', type: 'phone', mapTo: 'phone' },
  { key: 'news', label: 'Email me offers', type: 'consent', consent: { channel: 'email', purpose: 'marketing' } },
  { key: 'sms', label: 'Text me offers', type: 'consent', consent: { channel: 'sms', purpose: 'marketing' } },
];

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  consent = app.get(ConsentService);
  t = await signup(app, 'W7C Consent');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app?.close(); });

const uniq = () => rand(4);
const mkForm = async (extra: { target?: string; settings?: Record<string, unknown>; fields?: object[] } = {}) => {
  const slug = `f-${uniq()}`;
  const r = await A.post('/records/marketingForm', { name: slug, slug, fields: extra.fields ?? FIELDS, target: extra.target ?? 'lead', settings: extra.settings ?? {} });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  expect((await A.post(`/forms/${r.body.data.id}/publish`)).status).toBe(201);
  return { id: r.body.data.id as string, slug };
};
const submit = async (slug: string, data: Record<string, unknown>) => {
  const r = await pub(`/forms/${t.slug}/${slug}/submit`, { data });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { personId?: string | null };
};
const mkPerson = async (email: string | null, phone?: string): Promise<string> => {
  const r = await A.post('/records/person', {
    name: { firstName: 'Ada', lastName: `T${uniq()}` },
    ...(email ? { emails: { primaryEmail: email, additionalEmails: [] } } : {}),
    ...(phone ? { phones: { primaryPhoneNumber: phone, primaryPhoneCountryCode: 'NG', primaryPhoneCallingCode: '+234', additionalPhones: [] } } : {}),
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data.id as string;
};
const leadByEmail = (email: string) => tx<{ id: string } | null>(async (x) => (await row<{ id: string }>(x, sql`select id from lead where lower(emails->>'primaryEmail') = ${email} and deleted_at is null`)) ?? null);
const personByEmail = (email: string) => tx<{ id: string } | null>(async (x) => (await row<{ id: string }>(x, sql`select id from person where lower(emails->>'primaryEmail') = ${email} and deleted_at is null`)) ?? null);
const ledgerRows = (where: ReturnType<typeof sql>) => tx<Record<string, unknown>[]>((x) => rows(x, sql`select * from consent_record where ${where} order by created_at, id`));
const check = (personId: string, channel: string, purpose: string) => A.post('/consent/check', { personId, channel, purpose });

describe('lead-form consent is recorded and still governs the address', () => {
  it('records a lead-form tick against the lead and allows a later broadcast to that email', async () => {
    const f = await mkForm();
    const email = `lead-${uniq()}@example.com`;
    const res = await submit(f.slug, { name: 'Lead Only', email, news: true });
    expect(res.personId ?? null).toBeNull(); // no contact exists: this used to leave the ticked box on the submission only
    const lead = (await leadByEmail(email))!;
    const rowsOnLead = await ledgerRows(sql`subject_id = ${lead.id}`);
    expect(rowsOnLead).toHaveLength(1);
    expect(rowsOnLead[0]).toMatchObject({ subject_type: 'lead', person_id: null, contact_point: email, channel: 'EMAIL', purpose: 'marketing', status: 'GRANTED', lawful_basis: 'CONSENT' });
    expect(rowsOnLead[0]!.source).toMatch(/^form:/);
    expect(rowsOnLead[0]!.evidence).toMatchObject({ formId: f.id, text: 'Email me offers' });

    // The same address later becomes a contact (no lead conversion): marketing is allowed through the port the broadcasts use.
    const personId = await mkPerson(email);
    expect((await check(personId, 'EMAIL', 'marketing')).body.data).toMatchObject({ allowed: true });
    const other = await mkPerson(`other-${uniq()}@example.com`);
    expect((await check(other, 'EMAIL', 'marketing')).body.data).toMatchObject({ allowed: false, reason: 'no_consent' });
    // The consent also shows on the contact's own ledger and standing.
    const view = (await A.get(`/consent/people/${personId}`)).body.data;
    expect(view.ledger).toHaveLength(1);
    expect(view.standing[0]).toMatchObject({ status: 'GRANTED', subjectType: 'lead' });
  });
});

describe('opt-out on a contact point', () => {
  it('blocks every record that uses the phone number', async () => {
    const phone = `0803${String(Math.floor(1000000 + Math.random() * 8999999))}`;
    const p1 = await mkPerson(`a-${uniq()}@example.com`, phone);
    const p2 = await mkPerson(`b-${uniq()}@example.com`, phone);
    for (const p of [p1, p2]) await A.post(`/consent/people/${p}/grant`, { purpose: 'marketing', channel: 'SMS', source: 'test' });
    for (const p of [p1, p2]) expect((await consent.canContact(p, 'SMS', 'marketing', { ctx: sys(), at: NOON })).allowed).toBe(true);

    const w = await A.post('/consent/contact-points/withdraw', { address: phone, purpose: 'marketing', channel: 'SMS', source: 'stop-keyword' });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    for (const p of [p1, p2]) expect((await check(p, 'SMS', 'marketing')).body.data).toMatchObject({ allowed: false, reason: 'consent_withdrawn' });
    // A lead on the same number is covered too: its ledger shows the opt-out.
    const lookup = (await A.get(`/consent/contact-points?address=${encodeURIComponent(phone)}`)).body.data;
    expect(lookup.standing[0]).toMatchObject({ status: 'WITHDRAWN' });
    // A different number is unaffected.
    const p3 = await mkPerson(`c-${uniq()}@example.com`, '08039999999');
    await A.post(`/consent/people/${p3}/grant`, { purpose: 'marketing', channel: 'SMS', source: 'test' });
    expect((await consent.canContact(p3, 'SMS', 'marketing', { ctx: sys(), at: NOON })).allowed).toBe(true);
    expect((await A.post('/consent/contact-points/withdraw', { address: 'not-an-address', purpose: 'marketing', channel: 'EMAIL' })).status).toBe(400);
  });

  it('a newer explicit grant on the address supersedes an older opt-out', async () => {
    const email = `back-${uniq()}@example.com`;
    const p = await mkPerson(email);
    await A.post('/consent/contact-points/withdraw', { address: email, purpose: 'marketing', channel: 'EMAIL' });
    expect((await check(p, 'EMAIL', 'marketing')).body.data.allowed).toBe(false);
    await new Promise((r) => setTimeout(r, 15));
    await A.post('/consent/contact-points/grant', { address: email, purpose: 'marketing', channel: 'EMAIL', source: 'resubscribe' });
    expect((await check(p, 'EMAIL', 'marketing')).body.data.allowed).toBe(true);
  });
});

describe('DND beats a grant', () => {
  it('denies a number on the DND list even when consent is on the number', async () => {
    const phone = `0805${String(Math.floor(1000000 + Math.random() * 8999999))}`;
    const p = await mkPerson(null, phone);
    await A.post('/consent/contact-points/grant', { address: phone, purpose: 'marketing', channel: 'SMS', source: 'lead-form' });
    expect(await consent.canContact(p, 'SMS', 'marketing', { ctx: sys(), at: NOON })).toMatchObject({ allowed: true });
    expect((await A.post('/consent/dnd', { numbers: [phone], source: 'NCC' })).status).toBe(200);
    expect(await consent.canContact(p, 'SMS', 'marketing', { ctx: sys(), at: NOON })).toMatchObject({ allowed: false, reason: 'dnd' });
  });
});

describe('lead conversion carries consent over', () => {
  it('copies the lead entries and processing basis to the contact with the original evidence, once', async () => {
    const f = await mkForm({ settings: { privacyNotice: { lawfulBasis: 'LEGITIMATE_INTEREST', version: 'n-2026-1', text: 'We use your details to answer you.' } } });
    const email = `conv-${uniq()}@example.com`;
    await submit(f.slug, { name: 'Conv Ert', email, news: true });
    const lead = (await leadByEmail(email))!;
    const [orig] = await ledgerRows(sql`subject_id = ${lead.id}`);

    const res = await A.post(`/leads/${lead.id}/convert`, { createCompany: false });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const personId = res.body.data.personId as string;

    const carried = await ledgerRows(sql`person_id = ${personId}`);
    expect(carried).toHaveLength(1);
    expect(carried[0]).toMatchObject({ subject_type: 'person', purpose: 'marketing', channel: 'EMAIL', status: 'GRANTED', source: orig!.source, carried_from: orig!.id });
    expect(new Date(carried[0]!.created_at as string).getTime()).toBe(new Date(orig!.created_at as string).getTime());
    expect(carried[0]!.evidence).toMatchObject({ formId: f.id, at: (orig!.evidence as { at: string }).at, carriedFromLead: lead.id });
    const basis = await tx<Record<string, unknown>[]>((x) => rows(x, sql`select * from processing_basis where person_id = ${personId}`));
    expect(basis).toHaveLength(1);
    expect(basis[0]).toMatchObject({ lawful_basis: 'LEGITIMATE_INTEREST', notice_version: 'n-2026-1' });
    const audit = await tx<{ type: string }[]>((x) => rows(x, sql`select type from outbox_event where type = 'consent.carried_over' and record_id = ${personId}`));
    expect(audit).toHaveLength(1);
    expect((await check(personId, 'EMAIL', 'marketing')).body.data.allowed).toBe(true);

    // Idempotent: running the copy again adds nothing, and converting twice is still refused.
    const again = await tx<{ consent: number; processing: number }>((x) => carryLeadConsentToPerson(x, t.tenantId, lead.id, personId));
    expect(again).toEqual({ consent: 0, processing: 0 });
    expect(await ledgerRows(sql`person_id = ${personId}`)).toHaveLength(1);
    expect((await A.post(`/leads/${lead.id}/convert`, {})).status).toBe(409);
  });

  it('keeps an earlier withdrawal effective: the copy keeps the lead row timestamp', async () => {
    const email = `wd-${uniq()}@example.com`;
    const lead = await A.post('/records/lead', { name: { firstName: 'Wd', lastName: 'Lead' }, emails: { primaryEmail: email, additionalEmails: [] } });
    const leadId = lead.body.data.id as string;
    await A.post(`/consent/leads/${leadId}/grant`, { purpose: 'marketing', channel: 'EMAIL', address: email, source: 'agent' });
    await new Promise((r) => setTimeout(r, 15));
    await A.post(`/consent/leads/${leadId}/withdraw`, { purpose: 'marketing', channel: 'EMAIL', address: email, source: 'agent' });
    const r = await A.post(`/leads/${leadId}/convert`, { createCompany: false });
    const personId = r.body.data.personId as string;
    expect((await ledgerRows(sql`person_id = ${personId}`))).toHaveLength(2);
    expect((await check(personId, 'EMAIL', 'marketing')).body.data).toMatchObject({ allowed: false, reason: 'consent_withdrawn' });
  });
});

describe('form audience', () => {
  it('lead_and_contact creates the contact and a lead and records consent on both', async () => {
    const f = await mkForm({ settings: { audience: 'lead_and_contact' } });
    const email = `both-${uniq()}@example.com`;
    const res = await submit(f.slug, { name: 'Both Ways', email, phone: '08031112222', news: true });
    const person = (await personByEmail(email))!;
    const lead = (await leadByEmail(email))!;
    expect(person).toBeTruthy();
    expect(lead).toBeTruthy();
    expect(res.personId).toBe(person.id);
    expect(await ledgerRows(sql`person_id = ${person.id}`)).toHaveLength(1);
    expect(await ledgerRows(sql`subject_type = 'lead' and subject_id = ${lead.id}`)).toHaveLength(1);
    // Submitting again matches the contact and the open lead instead of duplicating either.
    await submit(f.slug, { name: 'Both Ways', email, phone: '08031112222', news: true });
    expect(await tx<number>(async (x) => (await row<{ n: number }>(x, sql`select count(*)::int n from person where lower(emails->>'primaryEmail') = ${email} and deleted_at is null`))!.n)).toBe(1);
    expect(await tx<number>(async (x) => (await row<{ n: number }>(x, sql`select count(*)::int n from lead where lower(emails->>'primaryEmail') = ${email} and deleted_at is null`))!.n)).toBe(1);
  });

  it('lead_and_contact matches an existing contact by phone when no email is given', async () => {
    const phone = `0806${String(Math.floor(1000000 + Math.random() * 8999999))}`;
    const existing = await mkPerson(null, phone);
    const f = await mkForm({ settings: { audience: 'lead_and_contact' } });
    const res = await submit(f.slug, { name: 'Phone Match', phone });
    expect(res.personId).toBe(existing);
  });

  it('forms without an audience behave as before: contact forms make a contact only, lead forms a lead', async () => {
    const contactForm = await mkForm({ target: 'contact' });
    const e1 = `old-c-${uniq()}@example.com`;
    const r1 = await submit(contactForm.slug, { name: 'Old Contact', email: e1, news: true });
    expect(r1.personId).toBe((await personByEmail(e1))!.id);
    expect(await leadByEmail(e1)).toBeNull();
    expect(await ledgerRows(sql`person_id = ${r1.personId}`)).toHaveLength(1);

    // A lead form for an address that already belongs to a contact: the tick goes to the contact only, as before.
    const leadForm = await mkForm({ target: 'lead' });
    const e2 = `old-l-${uniq()}@example.com`;
    const pid = await mkPerson(e2);
    await submit(leadForm.slug, { name: 'Old Lead', email: e2, news: true });
    expect(await ledgerRows(sql`person_id = ${pid}`)).toHaveLength(1);
    expect(await ledgerRows(sql`subject_type = 'lead'`).then((r) => r.filter((x) => x.contact_point === e2))).toHaveLength(0);
    // No privacy notice configured: no processing basis is invented.
    expect(await tx<number>(async (x) => (await row<{ n: number }>(x, sql`select count(*)::int n from processing_basis where person_id = ${pid}`))!.n)).toBe(0);
  });
});

describe('two bases', () => {
  it('stores the processing basis from the notice apart from communication consent', async () => {
    const f = await mkForm({ settings: { privacyNotice: { lawfulBasis: 'CONTRACT', version: 'v7' } } });
    const email = `bases-${uniq()}@example.com`;
    // Notice shown, box left unticked: processing is recorded, nothing may be marketed.
    await submit(f.slug, { name: 'No Tick', email });
    const lead = (await leadByEmail(email))!;
    expect(await ledgerRows(sql`subject_id = ${lead.id}`)).toHaveLength(0);
    const basis = (await A.get(`/consent/leads/${lead.id}`)).body.data;
    expect(basis.processing).toHaveLength(1);
    expect(basis.processing[0]).toMatchObject({ lawfulBasis: 'CONTRACT', noticeVersion: 'v7', leadId: lead.id });
    expect(basis.standing).toHaveLength(0);
    const p = await mkPerson(email);
    expect((await check(p, 'EMAIL', 'marketing')).body.data).toMatchObject({ allowed: false, reason: 'no_consent' });

    // Box ticked later: communication consent appears and the basis stays CONTRACT, it does not become CONSENT.
    await submit(f.slug, { name: 'No Tick', email, news: true });
    const after = (await A.get(`/consent/people/${p}`)).body.data;
    expect(after.standing[0]).toMatchObject({ status: 'GRANTED', lawfulBasis: 'CONSENT' });
    expect(after.processing).toHaveLength(1);
    expect(after.processing[0].lawfulBasis).toBe('CONTRACT');
    expect((await check(p, 'EMAIL', 'marketing')).body.data.allowed).toBe(true);

    // A changed notice version records a new basis row; a repeat of the same one does not.
    expect((await A.post(`/consent/people/${p}/processing`, { lawfulBasis: 'LEGITIMATE_INTEREST', noticeVersion: 'v8' })).status).toBe(201);
    expect((await A.post(`/consent/people/${p}/processing`, { lawfulBasis: 'LEGITIMATE_INTEREST', noticeVersion: 'v8' })).body.data.created).toBe(false);
    expect((await A.post(`/consent/people/${p}/processing`, { lawfulBasis: 'BOGUS' })).status).toBe(400);
  });
});

describe('DSAR export and erasure cover the new subjects', () => {
  it('exports lead, contact-point and processing rows, then erases or anonymises them', async () => {
    const email = `dsar-${uniq()}@example.com`;
    const phone = `0807${String(Math.floor(1000000 + Math.random() * 8999999))}`;
    const f = await mkForm({ settings: { privacyNotice: { lawfulBasis: 'CONSENT', version: 'v1' } } });
    await submit(f.slug, { name: 'Dee Sar', email, phone, news: true });
    const lead = (await leadByEmail(email))!;
    const p = await mkPerson(email, phone);
    await A.post('/consent/contact-points/withdraw', { address: phone, purpose: 'marketing', channel: 'SMS', source: 'stop', evidence: { who: 'dee' } });
    const hold = await A.post('/privacy/dsar', { type: 'ACCESS', personId: p, requesterName: 'Dee' });
    const id = hold.body.data.id as string;
    await A.post(`/privacy/dsar/${id}/identity`, { status: 'VERIFIED' });
    const done = await A.post(`/privacy/dsar/${id}/fulfil-access`);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const dl = await request(app.getHttpServer()).get(`/api/v1/privacy/dsar/${id}/export`).set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    const zip = await JSZip.loadAsync(dl.body as Buffer);
    const exported = JSON.parse(await zip.file('consent.json')!.async('string')) as { ledger: { subjectType: string }[]; processingBasis: { lawfulBasis: string; leadId: string | null }[] };
    expect(exported.ledger.map((l) => l.subjectType).sort()).toEqual(['contact_point', 'lead']);
    expect(exported.processingBasis).toEqual([expect.objectContaining({ lawfulBasis: 'CONSENT', leadId: lead.id })]);

    const er = (await A.post('/privacy/dsar', { type: 'ERASURE', personId: p })).body.data.id as string;
    await A.post(`/privacy/dsar/${er}/identity`, { status: 'VERIFIED' });
    const erased = await A.post(`/privacy/dsar/${er}/fulfil-erasure`, {});
    expect(erased.status, JSON.stringify(erased.body)).toBe(200);
    expect(erased.body.data.report.erased).toMatchObject({ consentRecord: 2, processingBasis: 1 });

    const leadRow = (await ledgerRows(sql`subject_id = ${lead.id}`))[0]!;
    expect(leadRow).toMatchObject({ evidence: null, source: null, ip_address: null });
    expect(leadRow.contact_point).toMatch(/^h:/); // the address is gone, an opt-out on it would still match
    expect(String(leadRow.contact_point)).not.toContain('@');
    const pointRow = (await ledgerRows(sql`subject_type = 'contact_point' and source is null and evidence is null`)).find((r) => String(r.contact_point).startsWith('h:'));
    expect(pointRow).toBeTruthy();
    expect(await tx<number>(async (x) => (await row<{ n: number }>(x, sql`select count(*)::int n from processing_basis where person_id = ${p}`))!.n)).toBe(0);
    expect(await tx<number>(async (x) => (await row<{ n: number }>(x, sql`select count(*)::int n from processing_basis where lead_id = ${lead.id} and evidence is null`))!.n)).toBe(1);
  });
});

describe('tenant isolation of the new routes', () => {
  it('never shows another tenant lead consent or contact-point rows', async () => {
    const f = await mkForm();
    const email = `iso-${uniq()}@example.com`;
    await submit(f.slug, { name: 'Iso Lead', email, news: true });
    const lead = (await leadByEmail(email))!;
    const other = await signup(app, 'W7C Other');
    const B = api(app, other.token, other.slug);
    expect((await B.get(`/consent/leads/${lead.id}`)).status).toBe(404);
    expect((await B.post(`/consent/leads/${lead.id}/grant`, { purpose: 'marketing', channel: 'EMAIL' })).status).toBe(404);
    expect((await B.post(`/consent/leads/${lead.id}/processing`, { lawfulBasis: 'CONSENT' })).status).toBe(404);
    const lookup = await B.get(`/consent/contact-points?address=${encodeURIComponent(email)}`);
    expect(lookup.status).toBe(200);
    expect(lookup.body.data.ledger).toEqual([]);
    expect(JSON.stringify(lookup.body)).not.toContain(lead.id);
    // The other tenant's opt-out on the same address does not leak into this tenant's decisions.
    await B.post('/consent/contact-points/withdraw', { address: email, purpose: 'marketing', channel: 'EMAIL' });
    const p = await mkPerson(email);
    expect((await check(p, 'EMAIL', 'marketing')).body.data.allowed).toBe(true);
    // Foreign header with this tenant's token is refused.
    expect((await request(app.getHttpServer()).get(`/api/v1/consent/leads/${lead.id}`).set('Authorization', `Bearer ${other.token}`).set('X-Kasuwa-Tenant', t.slug)).status).toBe(403);
    void randomUUID;
  });
});
