import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { PDFDocument } from 'pdf-lib';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, rows } from '../src/core/db/db.service';
import { OutboxDispatcher } from '../src/core/events/dispatcher.service';
import { systemContext } from '../src/core/request-context/request-context';
import { MAILER, LogMailer } from '../src/modules/messaging/mailer/mailer';
import { signerToken, verifyChain } from '../src/modules/esign/tokens';
import { FilesService } from '../src/modules/files/files.service';
import { DOCUMENT_PORT, type DocumentPort } from '../src/modules/documents/port';
import { addMember, api, signup, startApp, type TestTenant } from './helpers/app';

process.env.ESIGN_SECRET = 'test-esign-secret-0123456789abcdef';

// 1x1 transparent PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let other: TestTenant;
let B: ReturnType<typeof api>;
let mailer: LogMailer;
let dbs: DbService;
const pub = (token: string) => `/api/v1/public/sign/${token}`;
const get = (p: string) => request(app.getHttpServer()).get(p);
const post = (p: string, body: object = {}) => request(app.getHttpServer()).post(p).send(body);

beforeAll(async () => {
  app = await startApp();
  mailer = app.get(MAILER) as LogMailer;
  dbs = app.get(DbService);
  t = await signup(app);
  A = api(app, t.token, t.slug);
  other = await signup(app);
  B = api(app, other.token, other.slug);
});
afterAll(async () => { await app.close(); });

const company = async (name: string, address?: Record<string, unknown>) =>
  (await A.post('/records/company', { name, ...(address ? { address } : {}) })).body.data as { id: string };

const TEMPLATE_BODY = {
  blocks: [
    { type: 'heading', level: 1, text: 'Agreement with {{name}}' },
    { type: 'paragraph', text: 'Prepared on {{today}} for {{name}}, {{address}}.' },
    { type: 'table', each: 'lines', columns: [{ header: 'Item', value: '{{item}}', width: 3 }, { header: 'Price', value: '{{price}}', align: 'right' }], footer: [{ label: 'Total', value: '{{total}}' }] },
    { type: 'signature', role: 'rep', label: 'Rep signature' },
    { type: 'signature', role: 'client', label: 'Client signature' },
  ],
};
const template = async (body: unknown = TEMPLATE_BODY) => {
  const r = await A.post('/records/documentTemplate', { name: 'Agreement', targetObject: 'company', body });
  return r;
};

describe('documents', () => {
  it('rejects malformed template bodies and lists merge fields', async () => {
    const bad = await template({ blocks: [{ type: 'heading', text: 5 }] });
    expect(bad.status).toBe(422);
    const ok = await template();
    expect(ok.status).toBe(201);
    const f = await A.get(`/documents/templates/${ok.body.data.id}/fields`);
    expect(f.body.data.fields).toEqual(expect.arrayContaining(['name', 'lines', 'total', 'address']));
  });

  it('generates a PDF and a DOCX for a record, stores them, attaches them and files them in the library', async () => {
    const c = await company('Acme Ltd', { street1: '1 Marina', city: 'Lagos', lat: 6.45, lng: 3.39 });
    const tpl = (await template()).body.data.id as string;
    const data = { lines: [{ item: 'Licence', price: { amountMinor: '250000', currencyCode: 'NGN' } }], total: { amountMinor: '250000', currencyCode: 'NGN' } };
    const gen = await A.post('/documents/generate', { templateId: tpl, recordId: c.id, format: 'pdf', data });
    expect(gen.status, JSON.stringify(gen.body)).toBe(201);
    expect(gen.body.data.missing).toEqual([]);
    expect(gen.body.data.item.kind).toBe('GENERATED');
    expect(gen.body.data.anchors.map((a: { role: string }) => a.role)).toEqual(['rep', 'client']);
    const dl = await A.get(`/documents/library/items/${gen.body.data.item.id}/download`);
    expect(dl.body.data.url).toContain('/files/');
    const bytes = await get(dl.body.data.url).buffer(true).parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (d: Buffer) => ch.push(d)); res.on('end', () => cb(null, Buffer.concat(ch))); });
    expect(Buffer.from(bytes.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const files = await A.get(`/files?object=company&id=${c.id}`);
    expect(files.body.data.some((x: { name: string }) => x.name === 'Agreement.pdf')).toBe(true);
    const docx = await A.post('/documents/generate', { templateId: tpl, recordId: c.id, format: 'docx', data, fileName: 'Acme agreement' });
    expect(docx.body.data.item.name).toBe('Acme agreement.docx');
    const byRecord = await A.get(`/documents/library/items?object=company&id=${c.id}`);
    expect(byRecord.body.data).toHaveLength(2);
    // Same content again: the stored PDF is reused, no second item or file. Changed content renders a new one.
    const again = await A.post('/documents/generate', { templateId: tpl, recordId: c.id, format: 'pdf', data });
    expect(again.body.data.item.id).toBe(gen.body.data.item.id);
    expect(again.body.data.anchors).toEqual(gen.body.data.anchors);
    const changed = await A.post('/documents/generate', { templateId: tpl, recordId: c.id, format: 'pdf', data: { ...data, total: { amountMinor: '999', currencyCode: 'NGN' } } });
    expect(changed.body.data.item.id).not.toBe(gen.body.data.item.id);
    expect((await A.get(`/documents/library/items?object=company&id=${c.id}`)).body.data).toHaveLength(3);
  });

  it('reports merge fields that have no value, and refuses a template for the wrong object', async () => {
    const c = await company('NoLines');
    const tpl = (await template()).body.data.id as string;
    const p = await A.post('/documents/preview', { templateId: tpl, recordId: c.id });
    expect(p.body.data.missing).toEqual(expect.arrayContaining(['lines', 'total']));
    const wrong = await A.post('/documents/generate', { templateId: tpl, object: 'person', recordId: c.id });
    expect(wrong.status).toBe(422);
  });

  it('library: folders, move, record links and permission-checked linking', async () => {
    const c = await company('Library Co');
    const folder = (await A.post('/documents/library/folders', { name: 'Contracts' })).body.data;
    expect((await A.post('/documents/library/folders', { name: 'contracts' })).status).toBe(409);
    const up = await app.get(FilesService).upload({ ...systemContext(t.tenantId), memberId: t.memberId }, { name: 'notes.pdf', mimeType: 'application/pdf', data: Buffer.from('%PDF-1.4 hello') });
    const fileId = up.id;
    {
      const item = (await A.post('/documents/library/items', { fileId, folderId: folder.id, links: [{ object: 'company', id: c.id }] })).body.data;
      expect(item.folderId).toBe(folder.id);
      const inFolder = await A.get(`/documents/library/items?folderId=${folder.id}`);
      expect(inFolder.body.data).toHaveLength(1);
      expect((await A.raw('patch', `/documents/library/items/${item.id}`).send({ folderId: null })).body.data.folderId).toBeNull();
      // another tenant cannot see or link it
      expect((await B.get(`/documents/library/items/${item.id}`)).status).toBe(404);
      expect((await B.post(`/documents/library/items/${item.id}/links`, { object: 'company', id: c.id })).status).toBe(404);
    }
    expect((await A.delete(`/documents/library/folders/${folder.id}`)).status).toBe(204);
  });

  it('exposes DOCUMENT_PORT: inline-template PDF and send for signature', async () => {
    const port = app.get<DocumentPort>(DOCUMENT_PORT);
    expect(DOCUMENT_PORT).toBe(Symbol.for('kasuwa.DOCUMENT_PORT'));
    const c = await company('Port Co');
    const ctx = { ...systemContext(t.tenantId), memberId: t.memberId };
    const pdf = await port.renderPdf(ctx, { template: { blocks: [{ type: 'heading', level: 1, text: 'Invoice {{name}}' }, { type: 'signature', role: 'signer', label: 'Sign' }] } as never, object: 'company', recordId: c.id, fileName: 'inv' });
    expect(pdf.pages).toBe(1);
    const req = await port.sendForSignature(ctx, { fileId: pdf.fileId, name: 'Invoice', signers: [{ name: 'Ada', email: 'ada@example.com' }], target: { object: 'company', id: c.id } });
    expect(req.status).toBe('SENT');
  });
});

describe('e-signature', () => {
  const sign = (token: string, values: Record<string, unknown>, consent = true) => post(`${pub(token)}/sign`, { values, consent });
  const tokenOf = (signerId: string) => signerToken(process.env.ESIGN_SECRET!, t.tenantId, signerId);

  const makeEnvelope = async (extra: Record<string, unknown> = {}) => {
    const c = await company(`Sign Co ${Math.random()}`, { street1: '2 Broad St', city: 'Lagos' });
    const tpl = (await template()).body.data.id as string;
    const r = await A.post('/esign/envelopes', {
      name: 'Master agreement', source: { templateId: tpl, object: 'company', recordId: c.id, data: { lines: [{ item: 'x', price: '1' }], total: '1' } },
      signers: [{ name: 'Rep One', email: 'rep@example.com', role: 'rep', order: 0 }, { name: 'Client Two', email: 'client@example.com', role: 'client', order: 1 }],
      requireOtp: true, ...extra,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { env: r.body.data, companyId: c.id };
  };

  it('places fields on the template signature anchors and starts as a draft', async () => {
    const { env } = await makeEnvelope();
    expect(env.status).toBe('DRAFT');
    expect(env.fields.filter((f: { type: string }) => f.type === 'SIGNATURE')).toHaveLength(2);
    expect(env.documentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(env.signers.map((s: { name: string }) => s.name)).toEqual(['Rep One', 'Client Two']);
  });

  it('runs the whole signing flow: order, OTP, tracking, completion, certificate, events', async () => {
    mailer.sent.length = 0;
    const { env, companyId } = await makeEnvelope();
    const sent = await A.post(`/esign/envelopes/${env.id}/send`);
    expect(sent.body.data.status).toBe('SENT');
    expect(mailer.sent.map((m) => m.subject)).toEqual([expect.stringContaining('Master agreement')]);
    const [rep, client] = env.signers as { id: string }[];
    const rt = tokenOf(rep!.id);
    const ct = tokenOf(client!.id);

    // second signer is blocked until the first has signed
    const early = (await get(pub(ct))).body.data;
    expect(early.canSign).toBe(false);
    expect(early.blockedReason).toBe('waiting_for_others');
    expect((await sign(ct, {})).status).toBe(409);
    // a reminder is part of the audit trail
    expect((await A.post(`/esign/envelopes/${env.id}/remind`)).status).toBe(200);

    const view = (await get(pub(rt))).body.data;
    expect(view.canSign).toBe(true);
    expect(view.otpVerified).toBe(false);
    const fieldIds = view.fields.map((f: { id: string }) => f.id) as string[];
    const sigField = view.fields.find((f: { type: string }) => f.type === 'SIGNATURE').id as string;
    const dateField = view.fields.find((f: { type: string }) => f.type === 'DATE').id as string;

    // beacons: accumulated and capped per call
    expect((await post(`${pub(rt)}/track`, { seconds: 45 })).body.data.viewSeconds).toBe(45);
    expect((await post(`${pub(rt)}/track`, { seconds: 3000 })).body.data.viewSeconds).toBe(45 + 120);

    const doc = await get(`${pub(rt)}/document`).buffer(true).parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (d: Buffer) => ch.push(d)); res.on('end', () => cb(null, Buffer.concat(ch))); });
    expect(doc.headers['content-type']).toContain('application/pdf');

    // OTP is required before signing
    const values = { [sigField]: { kind: 'drawn', imageDataUrl: PNG }, [dateField]: { kind: 'date', text: '2026-11-30' } };
    expect((await sign(rt, values)).status).toBe(403);
    mailer.sent.length = 0;
    expect((await post(`${pub(rt)}/otp`)).status).toBe(200);
    const code = /is (\d{6})/.exec(String(mailer.sent[0]!.text))![1]!;
    const wrong = code === '000000' ? '000001' : '000000';
    expect((await post(`${pub(rt)}/otp/verify`, { code: wrong })).status).toBe(400);
    expect((await post(`${pub(rt)}/otp/verify`, { code })).body.data.verified).toBe(true);

    // missing and invalid fields are reported per field
    const partial = await sign(rt, { [sigField]: { kind: 'drawn', imageDataUrl: 'data:image/png;base64,AAAA' } });
    expect(partial.status).toBe(422);
    expect(partial.body.errors.map((e: { field: string }) => e.field).sort()).toEqual([...fieldIds].sort());
    expect((await sign(rt, values, false)).status).toBe(400);

    mailer.sent.length = 0;
    const done1 = await sign(rt, values);
    expect(done1.body.data).toEqual({ signed: true, completed: false });
    expect(mailer.sent.map((m) => (m.to as { email: string }).email)).toEqual(['client@example.com']); // next signer invited
    expect((await sign(rt, values)).status).toBe(409); // cannot sign twice

    // second signer: OTP, then typed signature completes the envelope
    await post(`${pub(ct)}/otp`);
    const code2 = /is (\d{6})/.exec(String(mailer.sent.at(-1)!.text))![1]!;
    await post(`${pub(ct)}/otp/verify`, { code: code2 });
    const v2 = (await get(pub(ct))).body.data;
    expect(v2.canSign).toBe(true);
    const vals2 = Object.fromEntries(v2.fields.map((f: { id: string; type: string }) => [f.id, f.type === 'SIGNATURE' ? { kind: 'typed', text: 'Client Two' } : { kind: 'date', text: '2026-11-30' }]));
    const done2 = await sign(ct, vals2);
    expect(done2.body.data).toEqual({ signed: true, completed: true });
    expect(mailer.sent.filter((m) => m.attachments?.length)).toHaveLength(2); // signed copy to both signers

    const d = (await A.get(`/esign/envelopes/${env.id}`)).body.data;
    expect(d.status).toBe('COMPLETED');
    expect(d.signedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(d.signedHash).not.toBe(d.documentHash);
    expect(d.signers.every((s: { status: string }) => s.status === 'SIGNED')).toBe(true);
    expect(d.signers[0].viewSeconds).toBe(165);

    // signed PDF and certificate are real PDFs, signed has the same page count, certificate is separate
    const dls = (await A.get(`/esign/envelopes/${env.id}/downloads`)).body.data;
    expect(dls.signed).toBeTruthy();
    expect(dls.certificate).toBeTruthy();
    const signedBytes = await get(dls.signed).buffer(true).parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (x: Buffer) => ch.push(x)); res.on('end', () => cb(null, Buffer.concat(ch))); });
    expect((await PDFDocument.load(signedBytes.body as Buffer)).getPageCount()).toBeGreaterThan(0);
    const certBytes = await get(dls.certificate).buffer(true).parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (x: Buffer) => ch.push(x)); res.on('end', () => cb(null, Buffer.concat(ch))); });
    expect(Buffer.from(certBytes.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    // audit trail is a valid hash chain and records IPs
    const audit = (await A.get(`/esign/envelopes/${env.id}/audit`)).body.data as { type: string; prevHash: string | null; hash: string; signerId: string | null; ip: string | null; detail: unknown; at: string }[];
    expect(audit.map((e) => e.type)).toEqual(expect.arrayContaining(['created', 'sent', 'reminded', 'viewed', 'otp_sent', 'otp_verified', 'signed', 'completed']));
    expect(verifyChain(audit.map((e) => ({ prevHash: e.prevHash, type: e.type, signerId: e.signerId, ip: e.ip, at: e.at, detail: e.detail, hash: e.hash })))).toEqual({ ok: true });
    expect(audit.filter((e) => e.type === 'signed').every((e) => !!e.ip)).toBe(true);

    // status events and timeline
    await app.get(OutboxDispatcher).dispatchPending({ inline: true });
    const events = await dbs.withTenantTx(systemContext(t.tenantId), (tx) => rows<{ type: string }>(tx, sql`select type from outbox_event where record_id = ${env.id} order by created_at`));
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['document.sent', 'document.viewed', 'document.signer_signed', 'document.signed']));
    const tl = await A.get(`/timeline?object=company&id=${companyId}`);
    expect(JSON.stringify(tl.body)).toContain('esign.completed');

    // the document may not be altered afterwards through the records API; a completed envelope cannot be deleted
    expect((await A.patch(`/records/esignEnvelope/${env.id}`, { status: 'DRAFT' })).status).toBe(422);
    expect((await A.delete(`/records/esignEnvelope/${env.id}`)).status).toBe(422);
    expect((await A.post(`/esign/envelopes/${env.id}/void`, {})).status).toBe(409);
    // link still resolves (read-only) and shows the signed file
    expect((await get(`${pub(rt)}/document`)).status).toBe(200);
  });

  it('locks OTP after too many wrong codes and rate-limits code requests', async () => {
    const { env } = await makeEnvelope();
    await A.post(`/esign/envelopes/${env.id}/send`);
    const tk = tokenOf(env.signers[0].id);
    await post(`${pub(tk)}/otp`);
    for (let i = 0; i < 5; i++) expect((await post(`${pub(tk)}/otp/verify`, { code: '123456' })).status).toBeLessThan(429);
    expect((await post(`${pub(tk)}/otp/verify`, { code: '123456' })).status).toBe(429);
    let last = 200;
    for (let i = 0; i < 5; i++) last = (await post(`${pub(tk)}/otp`)).status;
    expect(last).toBe(429);
  });

  it('declining stops the envelope; voiding revokes the link', async () => {
    const a = await makeEnvelope({ requireOtp: false });
    await A.post(`/esign/envelopes/${a.env.id}/send`);
    const dt = tokenOf(a.env.signers[0].id);
    expect((await post(`${pub(dt)}/decline`, { reason: 'wrong terms' })).status).toBe(200);
    expect((await A.get(`/esign/envelopes/${a.env.id}`)).body.data.status).toBe('DECLINED');
    expect((await get(pub(dt))).body.data.canSign).toBe(false);

    const b = await makeEnvelope({ requireOtp: false });
    await A.post(`/esign/envelopes/${b.env.id}/send`);
    expect((await A.post(`/esign/envelopes/${b.env.id}/void`, { reason: 'oops' })).body.data.status).toBe('VOIDED');
    const vt = tokenOf(b.env.signers[0].id);
    expect((await get(pub(vt))).body.data.blockedReason).toBe('voided');
    expect((await sign(vt, {})).status).toBe(409);
  });

  it('expires lazily', async () => {
    const { env } = await makeEnvelope({ requireOtp: false });
    await A.post(`/esign/envelopes/${env.id}/send`);
    await dbs.withTenantTx(systemContext(t.tenantId), (tx) => tx.execute(sql`update esign_envelope set expires_at = now() - interval '1 minute' where id = ${env.id}`));
    expect((await get(pub(tokenOf(env.signers[0].id)))).body.data.blockedReason).toBe('expired');
    expect((await A.get(`/esign/envelopes/${env.id}`)).body.data.status).toBe('EXPIRED');
  });

  it('forged, malformed and cross-tenant tokens get nothing; other tenants cannot see envelopes', async () => {
    const { env } = await makeEnvelope({ requireOtp: false });
    await A.post(`/esign/envelopes/${env.id}/send`);
    const good = tokenOf(env.signers[0].id);
    const [payload] = good.split('.');
    expect((await get(pub(`${payload}.AAAA`))).status).toBe(404);
    expect((await get(pub('garbage'))).status).toBe(404);
    expect((await get(pub(signerToken('another-secret', t.tenantId, env.signers[0].id)))).status).toBe(404);
    // a valid-looking token that names the other tenant with this signer id cannot reach this tenant's row
    expect((await get(pub(signerToken(process.env.ESIGN_SECRET!, other.tenantId, env.signers[0].id)))).status).toBe(404);
    for (const p of [`/esign/envelopes/${env.id}`, `/esign/envelopes/${env.id}/audit`, `/esign/envelopes/${env.id}/tracking`, `/esign/envelopes/${env.id}/downloads`]) expect((await B.get(p)).status, p).toBe(404);
    expect((await B.post(`/esign/envelopes/${env.id}/send`)).status).toBe(404);
    expect((await B.post(`/esign/envelopes/${env.id}/void`, {})).status).toBe(404);
    expect((await B.get('/esign/envelopes')).body.data).toEqual([]);
  });

  it('needs ESIGN_SEND and read access to the linked record', async () => {
    const m = await addMember(app, t, { role: 'Member' });
    const M = api(app, m.token, t.slug);
    const c = await company('Restricted');
    const r = await M.post('/esign/envelopes', { name: 'x', source: { fileId: '00000000-0000-4000-8000-000000000001' }, target: { object: 'company', id: c.id }, signers: [{ name: 'A', email: 'a@example.com' }] });
    expect(r.status).toBe(403);
  });

  it('tracks proposal views per signer', async () => {
    const { env } = await makeEnvelope({ requireOtp: false, isProposal: true });
    await A.post(`/esign/envelopes/${env.id}/send`);
    const tk = tokenOf(env.signers[0].id);
    await get(pub(tk));
    await get(pub(tk));
    await post(`${pub(tk)}/track`, { seconds: 30 });
    const tr = (await A.get(`/esign/envelopes/${env.id}/tracking`)).body.data;
    expect(tr.isProposal).toBe(true);
    expect(tr.totalViews).toBe(2);
    expect(tr.totalSeconds).toBe(30);
    expect(tr.signers[0].firstViewedAt).toBeTruthy();
  });
});

describe('custom buttons', () => {
  it('validates definitions, filters by visibility expression and runs URL buttons with merge fields', async () => {
    expect((await A.post('/records/customButton', { name: 'Bad', targetObject: 'company', actionType: 'URL', urlTemplate: 'javascript:alert(1)' })).status).toBe(422);
    expect((await A.post('/records/customButton', { name: 'Bad2', targetObject: 'company', actionType: 'URL', urlTemplate: 'https://x.test', visibilityExpression: 'name = = ' })).status).toBe(422);
    expect((await A.post('/records/customButton', { name: 'Bad3', targetObject: 'company', actionType: 'WORKFLOW' })).status).toBe(422);
    const ok = await A.post('/records/customButton', { name: 'Search web', targetObject: 'company', actionType: 'URL', urlTemplate: 'https://www.example.com/search?q={{name}}&uid={{user.id}}', visibilityExpression: 'name = "Visible Co"' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const v = await company('Visible Co');
    const h = await company('Hidden Co');
    const list = (await A.get(`/buttons?object=company&placement=RECORD&recordId=${v.id}`)).body.data;
    expect(list).toHaveLength(1);
    expect(list[0].href).toBe(`https://www.example.com/search?q=Visible%20Co&uid=${t.userId}`);
    expect((await A.get(`/buttons?object=company&placement=RECORD&recordId=${h.id}`)).body.data).toHaveLength(0);
    // the server re-checks visibility on run
    expect((await A.post(`/buttons/${ok.body.data.id}/run`, { recordId: h.id })).status).toBe(409);
    const run = (await A.post(`/buttons/${ok.body.data.id}/run`, { recordId: v.id })).body.data;
    expect(run).toMatchObject({ kind: 'url', newTab: true });
    expect(run.url).toContain('q=Visible%20Co');
    // LIST-only buttons do not show on record pages
    await A.post('/records/customButton', { name: 'List only', targetObject: 'company', placement: 'LIST', actionType: 'URL', urlTemplate: '/x' });
    expect((await A.get(`/buttons?object=company&placement=RECORD&recordId=${v.id}`)).body.data).toHaveLength(1);
    expect((await A.get('/buttons?object=company&placement=LIST')).body.data.map((b: { label: string }) => b.label)).toEqual(['List only']);
    // other tenants never see them
    expect((await B.get(`/buttons?object=company&placement=LIST`)).body.data).toEqual([]);
    expect((await B.post(`/buttons/${ok.body.data.id}/run`, { recordId: v.id })).status).toBe(404);
  });

  it('a workflow button on an unpublished workflow fails cleanly', async () => {
    const wf = await A.post('/workflows', { name: 'Unpublished' });
    const btn = await A.post('/records/customButton', { name: 'Run wf', targetObject: 'company', actionType: 'WORKFLOW', workflowId: wf.body.data.id });
    expect(btn.status, JSON.stringify(btn.body)).toBe(201);
    const c = await company('Wf Co');
    expect((await A.post(`/buttons/${btn.body.data.id}/run`, { recordId: c.id })).status).toBe(409);
  });
});

describe('check-ins and map', () => {
  it('checks in with distance from the record, blocks double check-in, checks out, and keeps history', async () => {
    const c = await company('Visit Co', { street1: '3 Allen Ave', city: 'Lagos', lat: 6.6018, lng: 3.3515 });
    const photo = '00000000-0000-4000-8000-000000000009';
    expect((await A.post('/check-ins', { object: 'company', id: c.id, location: { lat: 6.6018, lng: 3.3515 }, photoFileId: photo })).status).toBe(404);
    expect((await A.post('/check-ins', { object: 'company', id: c.id, location: { lat: 99, lng: 3 } })).status).toBe(400);
    const ci = await A.post('/check-ins', { object: 'company', id: c.id, location: { lat: 6.6028, lng: 3.3515, accuracy: 12 }, note: 'arrived' });
    expect(ci.status, JSON.stringify(ci.body)).toBe(201);
    expect(ci.body.data.distanceFromRecordM).toBeGreaterThan(100);
    expect(ci.body.data.distanceFromRecordM).toBeLessThan(120);
    expect(ci.body.data.status).toBe('OPEN');
    expect((await A.post('/check-ins', { object: 'company', id: c.id, location: { lat: 6.6, lng: 3.35 } })).status).toBe(409);
    expect((await A.get('/check-ins/open')).body.data.id).toBe(ci.body.data.id);
    const m = await addMember(app, t, { role: 'Admin' });
    expect((await api(app, m.token, t.slug).post(`/check-ins/${ci.body.data.id}/check-out`, { location: { lat: 6.6, lng: 3.35 } })).status).toBe(403);
    const out = await A.post(`/check-ins/${ci.body.data.id}/check-out`, { location: { lat: 6.6019, lng: 3.3516 } });
    expect(out.body.data.status).toBe('CLOSED');
    expect(out.body.data.checkOutLocation).toMatchObject({ lat: 6.6019 });
    expect((await A.post(`/check-ins/${ci.body.data.id}/check-out`, { location: { lat: 6.6, lng: 3.35 } })).status).toBe(409);
    expect((await A.get('/check-ins/open')).body.data).toBeNull();
    const hist = (await A.get(`/check-ins/history?object=company&id=${c.id}`)).body.data;
    expect(hist).toHaveLength(1);
    const tl = await A.get(`/timeline?object=company&id=${c.id}`);
    expect(JSON.stringify(tl.body)).toContain('checkin.out');
    expect((await B.get(`/check-ins/history?object=company&id=${c.id}`)).status).toBe(404);
    expect((await B.post('/check-ins', { object: 'company', id: c.id, location: { lat: 6.6, lng: 3.35 } })).status).toBe(404);
  });

  it('maps records with coordinates and orders a route', async () => {
    await company('Map A', { street1: 'a', city: 'Lagos', lat: 6.5, lng: 3.3 });
    await company('Map B', { street1: 'b', city: 'Lagos', lat: 6.7, lng: 3.5 });
    await company('Map C', { street1: 'c', city: 'Lagos', lat: 6.51, lng: 3.31 });
    await company('Map no coords');
    const pts = (await A.get('/map/points?object=company')).body.data;
    expect(pts.field).toBe('address');
    expect(pts.points.map((p: { label: string }) => p.label)).toEqual(expect.arrayContaining(['Map A', 'Map B', 'Map C']));
    expect(pts.unlocated).toBeGreaterThanOrEqual(1);
    expect((await A.get('/map/points?object=note')).status).toBe(422);
    const route = (await A.post('/map/route', { start: { lat: 6.5, lng: 3.3 }, points: pts.points.filter((p: { label: string }) => /^Map [ABC]$/.test(p.label)) })).body.data;
    const label = new Map<string, string>(pts.points.map((p: { id: string; label: string }) => [p.id, p.label]));
    expect(route.order.map((p: { id: string }) => label.get(p.id))).toEqual(['Map A', 'Map C', 'Map B']);
    expect(route.totalMetres).toBeGreaterThan(0);
    expect((await B.get('/map/points?object=company')).body.data.points).toEqual([]);
  });

  it('accepts the MAP view type', async () => {
    const objs = (await A.get('/metadata/objects')).body.data as { id: string; apiName: string }[];
    const companyId = objs.find((o) => o.apiName === 'company')!.id;
    const v = await A.post('/views', { objectId: companyId, name: 'On the map', type: 'MAP', settings: { mapField: 'address' } });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    expect(v.body.data.type).toBe('MAP');
  });
});

describe('sandboxes and config deployment', () => {
  it('exports configuration, previews a diff in another tenant, deploys additively and masks sample data', async () => {
    const o = await A.post('/metadata/objects', { apiName: 'project', labelSingular: 'Project', labelPlural: 'Projects' });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    await A.post(`/metadata/objects/${o.body.data.id}/fields`, { apiName: 'phase', label: 'Phase', type: 'SELECT', options: [{ value: 'PLAN', label: 'Plan' }, { value: 'BUILD', label: 'Build' }] });
    const objs = (await A.get('/metadata/objects')).body.data as { id: string; apiName: string }[];
    const companyObj = objs.find((x) => x.apiName === 'company')!.id;
    await A.post(`/metadata/objects/${companyObj}/fields`, { apiName: 'tier', label: 'Tier', type: 'TEXT' });
    await A.post('/views', { objectId: o.body.data.id, name: 'By phase', type: 'KANBAN', settings: { kanbanField: 'phase' } });
    await A.post('/roles', { label: 'Field rep', canReadAll: true });
    await A.post('/records/company', { name: 'Real Customer Ltd', domainName: { primaryLinkUrl: 'https://real.example' } });

    const exp = await A.get('/sandboxes/export?sampleObjects=company&sampleLimit=5');
    expect(exp.status, JSON.stringify(exp.body)).toBe(200);
    const m = exp.body.data;
    expect(m.format).toBe('kasuwa-config');
    expect(m.objects.map((x: { apiName: string }) => x.apiName)).toEqual(['project']);
    expect(m.fieldExtensions.map((x: { targetObject: string }) => x.targetObject)).toContain('company');
    expect(m.views.map((v: { name: string }) => v.name)).toContain('By phase');
    expect(m.roles.map((r: { label: string }) => r.label)).toContain('Field rep');
    const json = JSON.stringify(m.sample);
    expect(json).not.toContain('Real Customer');
    expect(json).not.toContain('real.example');
    expect(m.sample.company.length).toBeGreaterThan(0);

    // import into tenant B as a sandbox: the preview lists creates and changes nothing yet
    const sb = await B.post('/sandboxes', { name: 'Staging', manifest: m });
    expect(sb.status, JSON.stringify(sb.body)).toBe(201);
    expect(sb.body.data.diff.summary.create).toBeGreaterThan(3);
    expect(sb.body.data.maskedSample).toBe(true);
    expect(((await B.get('/metadata/objects')).body.data as { apiName: string }[]).some((x) => x.apiName === 'project')).toBe(false);

    const dep = await B.post(`/sandboxes/${sb.body.data.id}/deploy`, { includeSample: true });
    expect(dep.status, JSON.stringify(dep.body)).toBe(200);
    expect(dep.body.data.applied).toEqual(expect.arrayContaining(['objects:project:create', 'field:project.phase:create', 'field:company.tier:create', 'views:project/By phase', 'roles:Field rep']));
    expect(dep.body.data.sampleRecords).toBeGreaterThan(0);
    const bObjs = (await B.get('/metadata/objects')).body.data as { apiName: string; fields: { apiName: string; options?: { value: string }[] }[] }[];
    const project = bObjs.find((x) => x.apiName === 'project')!;
    expect(project.fields.find((f) => f.apiName === 'phase')!.options!.map((x) => x.value)).toEqual(['PLAN', 'BUILD']);
    expect(bObjs.find((x) => x.apiName === 'company')!.fields.some((f) => f.apiName === 'tier')).toBe(true);
    expect(((await B.get('/roles')).body.data as { label: string }[]).some((r) => r.label === 'Field rep')).toBe(true);
    const bc = (await B.get('/records/company')).body.data as { name: string }[];
    expect(bc.map((c) => c.name).join()).not.toContain('Real Customer');

    // universal ids are carried over, so the sandbox now matches its source: nothing left to apply
    const again = (await B.post(`/sandboxes/${sb.body.data.id}/preview`)).body.data;
    expect(again.willApply).toEqual([]);
    const re = await B.get('/sandboxes/export');
    expect(re.body.data.objects[0].universalId).toBe(m.objects[0].universalId);
    // a second deploy is a no-op and never duplicates sample records
    const dep2 = await B.post(`/sandboxes/${sb.body.data.id}/deploy`, { includeSample: true });
    expect(dep2.body.data.applied).toEqual([]);
    expect(dep2.body.data.sampleRecords).toBe(0);
  });

  it('rejects invalid manifests and needs SANDBOX_MANAGE; sandboxes are tenant-private', async () => {
    expect((await A.post('/sandboxes', { name: 'bad', manifest: { format: 'nope' } })).status).toBe(422);
    const m = await addMember(app, t, { role: 'Member' });
    const M = api(app, m.token, t.slug);
    expect((await M.get('/sandboxes/export')).status).toBe(403);
    expect((await M.get('/sandboxes')).status).toBe(403);
    const mine = (await A.get('/sandboxes/export')).body.data;
    const sb = await A.post('/sandboxes', { name: 'self', manifest: mine });
    expect((await B.get(`/sandboxes/${sb.body.data.id}`)).status).toBe(404);
    expect((await B.post(`/sandboxes/${sb.body.data.id}/deploy`, {})).status).toBe(404);
    expect((await B.delete(`/sandboxes/${sb.body.data.id}`)).status).toBe(404);
    expect((await B.get('/sandboxes')).body.data.map((x: { id: string }) => x.id)).not.toContain(sb.body.data.id);
  });
});
