import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DbService, row } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let dbs: DbService;

const count = (text: ReturnType<typeof sql>) => dbs.withTenantTx(systemContext(t.tenantId), async (x) => Number((await row<{ n: string }>(x, text))!.n));
const generated = () => count(sql`select count(*)::text as n from library_item where kind = 'GENERATED'`);
const attached = (qid: string) => count(sql`select count(*)::text as n from attachment where target_object = 'quote' and target_id = ${qid} and deleted_at is null`);
const view = (qid: string): Promise<request.Response> => A.get(`/quotes/${qid}/pdf`).buffer(true).parse((res, cb) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W7A Dedupe');
  A = api(app, t.token, t.slug);
  dbs = app.get(DbService);
});
afterAll(async () => { await app?.close(); });

describe('rendered PDFs are deduplicated by template version and content', () => {
  it('two views of an unchanged quote produce one file and one attachment; an edit produces a second', async () => {
    const company = (await A.post('/records/company', { name: 'Dedupe Co' })).body.data.id as string;
    const qid = (await A.post('/records/quote', { companyId: company, currency: 'NGN' })).body.data.id as string;
    expect((await A.raw('put', `/quotes/${qid}/lines`).send({ lines: [{ description: 'Setup fee', quantity: 2, unitPriceMinor: '50000' }] })).status).toBe(200);
    const before = await generated();

    const first = await view(qid);
    const second = await view(qid);
    expect(first.status).toBe(200);
    expect((first.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect((second.body as Buffer).equals(first.body as Buffer)).toBe(true);
    expect(await generated()).toBe(before + 1);
    expect(await attached(qid)).toBe(1);

    // concurrent identical views also share one render
    const [c1, c2] = await Promise.all([view(qid), view(qid)]);
    expect(c1.status).toBe(200);
    expect(c2.status).toBe(200);
    expect(await generated()).toBe(before + 1);

    expect((await A.raw('put', `/quotes/${qid}/lines`).send({ lines: [{ description: 'Setup fee', quantity: 3, unitPriceMinor: '50000' }] })).status).toBe(200);
    const edited = await view(qid);
    expect(edited.status).toBe(200);
    expect((edited.body as Buffer).equals(first.body as Buffer)).toBe(false);
    expect(await generated()).toBe(before + 2);
    expect(await attached(qid)).toBe(2);

    await view(qid);
    expect(await generated()).toBe(before + 2);
    const keys = await count(sql`select count(distinct render_key)::text as n from library_item where kind = 'GENERATED' and render_key is not null`);
    expect(keys).toBeGreaterThanOrEqual(2);
  });

  it('a new template version renders a new file, and a deleted file is rendered again', async () => {
    const company = (await A.post('/records/company', { name: 'Template Dedupe Co' })).body.data.id as string;
    const tpl = await A.post('/records/documentTemplate', { name: 'Dedupe quote', targetObject: 'quote', body: { blocks: [{ type: 'heading', level: 1, text: 'V1 {{record.quoteNumber}}' }] } });
    expect(tpl.status, JSON.stringify(tpl.body)).toBe(201);
    const qid = (await A.post('/records/quote', { companyId: company, currency: 'NGN' })).body.data.id as string;
    await A.raw('put', `/quotes/${qid}/lines`).send({ lines: [{ description: 'Item', quantity: 1, unitPriceMinor: '1000' }] });
    const before = await generated();
    await view(qid);
    await view(qid);
    expect(await generated()).toBe(before + 1);

    const upd = await A.patch(`/records/documentTemplate/${tpl.body.data.id}`, { body: { blocks: [{ type: 'heading', level: 1, text: 'V2 {{record.quoteNumber}}' }] } });
    expect(upd.status, JSON.stringify(upd.body)).toBe(200);
    await view(qid);
    expect(await generated()).toBe(before + 2);

    // the stored file disappears (soft delete): the next view renders it again instead of failing
    await dbs.withTenantTx(systemContext(t.tenantId), (x) => x.execute(sql`update stored_file set deleted_at = now() where id in (select file_id from library_item where template_id = ${tpl.body.data.id})`));
    expect((await view(qid)).status).toBe(200);
    expect(await generated()).toBe(before + 3);
  });
});
