import { readFile } from 'node:fs/promises';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { DbService } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { MAILER, type LogMailer } from '../src/modules/messaging/mailer/mailer';
import { parseCsv } from '../src/modules/import-export/csv';
import { JobsService } from '../src/modules/common/jobs.service';
import { addMember, api, signup, startApp, type TestTenant } from './helpers/app';

process.env.WORKER_INLINE = 'true'; // run S2 queue jobs inside the test process
let app: NestExpressApplication;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
let memberToken: string;
let strip: () => Promise<void>;

const wait = async <T>(fn: () => Promise<T | undefined>, ms = 20_000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 150));
  }
};

const money = (n: number) => ({ amountMinor: String(n * 100), currencyCode: 'NGN' });

beforeAll(async () => {
  app = await startApp();
  // Jobs are consumed by registered workers, which start only when asked (worker process / WORKER_INLINE).
  await app.get(JobsService).startWorkers();
  a = await signup(app);
  b = await signup(app);
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
  memberToken = (await addMember(app, a, { role: 'Member' })).token;
  const dbs = app.get(DbService);
  strip = async () => void (await dbs.withTenantTx(systemContext(a.tenantId), (tx) => tx.execute(sql`delete from role_permission_flag where flag in ('IMPORT_CSV', 'EXPORT_CSV') and role_id = (select id from role where label = 'Member')`)));

  const stages = ['QUALIFICATION', 'DISCOVERY', 'WON', 'WON', 'LOST'];
  const records = stages.map((stage, i) => ({ name: `Deal ${i}`, stage, ...(stage === 'WON' || stage === 'LOST' ? { winLossReason: 'OTHER' } : {}), amount: money((i + 1) * 100), closeDate: `2026-0${1 + (i % 3)}-1${i}` }));
  const res = await A.post('/records/opportunity/batch', { records });
  expect(res.status).toBe(201);
});
afterAll(async () => {
  await app.close();
});

describe('views API', () => {
  it('seeds default views and supports CRUD, duplicate and favourites', async () => {
    const list = await A.get('/views?object=opportunity');
    expect(list.status).toBe(200);
    expect(list.body.data.map((v: { name: string }) => v.name)).toEqual(['All opportunities', 'Pipeline']);
    const pipeline = list.body.data[1];
    expect(pipeline.type).toBe('KANBAN');
    expect(pipeline.settings.kanbanField).toBe('stage');

    const created = await A.post('/views', { objectId: pipeline.objectId, name: 'Big deals', filter: { 'amount.amountMinor': { gte: 20000 } }, sorts: [{ field: 'name', dir: 'asc' }] });
    expect(created.status).toBe(201);
    const id = created.body.data.id;

    const patched = await A.patch(`/views/${id}`, { name: 'Big deals!', settings: { compact: true } });
    expect(patched.body.data.name).toBe('Big deals!');
    expect(patched.body.data.filter).toEqual({ 'amount.amountMinor': { gte: 20000 } });

    const dup = await A.post(`/views/${id}/duplicate`);
    expect(dup.body.data.visibility).toBe('PRIVATE');

    expect((await A.post('/views/reorder', { ids: [dup.body.data.id, id] })).status).toBe(204);
    const fav = await A.post('/favourites', { kind: 'VIEW', viewId: id });
    expect(fav.status).toBe(201);
    expect((await A.get('/favourites')).body.data).toHaveLength(1);

    expect((await A.delete(`/views/${dup.body.data.id}`)).status).toBe(204);
    expect((await A.get(`/views/${dup.body.data.id}`)).status).toBe(404);
  });

  it('isolates tenants', async () => {
    const v = (await A.get('/views?object=opportunity')).body.data[0];
    expect((await B.get(`/views/${v.id}`)).status).toBe(404);
    expect((await B.patch(`/views/${v.id}`, { name: 'x' })).status).toBe(404);
    expect((await B.get('/views?object=opportunity')).body.data.every((x: { id: string }) => x.id !== v.id)).toBe(true);
  });

  it('only lets members with VIEWS create shared views', async () => {
    const objectId = (await A.get('/views?object=person')).body.data[0].objectId;
    const m = api(app, memberToken, a.slug);
    expect((await m.post('/views', { objectId, name: 'Shared by member' })).status).toBe(403);
    expect((await m.post('/views', { objectId, name: 'Mine', visibility: 'PRIVATE' })).status).toBe(201);
  });
});

describe('chart data, dashboards and reports', () => {
  it('computes grouped aggregates on the server', async () => {
    const r = await A.post('/charts/data', { object: 'opportunity', aggregate: { op: 'count' }, groupBy: { field: 'stage' } });
    expect(r.status).toBe(200);
    expect(r.body.data.points.map((p: { key: string; value: number; label: string }) => [p.key, p.value])).toEqual([['QUALIFICATION', 1], ['DISCOVERY', 1], ['WON', 2], ['LOST', 1]]);
    expect(r.body.data.points[0].label).toBe('Qualification');

    const sum = await A.post('/charts/data', { object: 'opportunity', aggregate: { op: 'sum', field: 'amount' }, groupBy: { field: 'stage' }, sort: 'valueDesc' });
    expect(sum.body.data.points[0]).toMatchObject({ key: 'WON', value: 3 * 100 * 100 + 4 * 100 * 100 });
    expect(sum.body.data.meta.valueType).toBe('CURRENCY');

    const byMonth = await A.post('/charts/data', { object: 'opportunity', aggregate: { op: 'count' }, groupBy: { field: 'closeDate', granularity: 'month' }, cumulative: true });
    expect(byMonth.body.data.points.at(-1).value).toBe(5);

    const bad = await A.post('/charts/data', { object: 'opportunity', aggregate: { op: 'sum', field: 'stage' } });
    expect(bad.status).toBe(400);
  });

  it('dashboards: widgets, dashboard-wide filter, duplicate, layout', async () => {
    const d = await A.post('/dashboards', {
      title: 'Sales',
      filters: [{ id: 'f1', object: 'opportunity', field: 'stage', condition: { eq: 'WON' } }],
      widgets: [
        { type: 'KPI', title: 'Deals', config: { object: 'opportunity', aggregate: { op: 'count' } } },
        { type: 'BAR', title: 'By stage', grid: { x: 4, y: 0, w: 6, h: 4 }, config: { object: 'opportunity', aggregate: { op: 'count' }, groupBy: { field: 'stage' } } },
        { type: 'TABLE', title: 'Latest', config: { object: 'opportunity', columns: ['name', 'stage'], limit: 3 } },
        { type: 'RICH_TEXT', config: { text: 'hello' } },
      ],
    });
    expect(d.status).toBe(201);
    const widgets = d.body.data.widgets as { id: string; type: string }[];
    const kpiId = widgets.find((w) => w.type === 'KPI')!.id;
    const kpi = await A.post(`/dashboard-widgets/${kpiId}/data`);
    expect(kpi.body.data.points[0].value).toBe(2); // filtered to WON by the dashboard filter
    const unfiltered = await A.post(`/dashboard-widgets/${kpiId}/data`, { filters: [] });
    expect(unfiltered.body.data.points[0].value).toBe(5);
    const table = await A.post(`/dashboard-widgets/${widgets.find((w) => w.type === 'TABLE')!.id}/data`);
    expect(table.body.data.rows).toHaveLength(2);

    const dup = await A.post(`/dashboards/${d.body.data.id}/duplicate`);
    expect(dup.body.data.title).toBe('Sales (copy)');
    expect(dup.body.data.widgets).toHaveLength(4);
    expect(dup.body.data.filters).toHaveLength(1);

    const layout = await A.raw('put' as never, `/dashboards/${d.body.data.id}/layout`).send({ items: [{ id: kpiId, grid: { x: 2, y: 2, w: 3, h: 2 } }] });
    expect(layout.status).toBe(204);
    const got = await A.get(`/dashboards/${d.body.data.id}`);
    expect(got.body.data.widgets.find((w: { id: string }) => w.id === kpiId).grid).toEqual({ x: 2, y: 2, w: 3, h: 2 });
    expect((await B.get(`/dashboards/${d.body.data.id}`)).status).toBe(404);
  });

  it('reports: validates, runs summary and matrix, exports CSV/XLSX/PDF', async () => {
    const objectId = (await A.get('/views?object=opportunity')).body.data[0].objectId;
    const bad = await A.post('/reports', { name: 'Bad', type: 'MATRIX', objectId, groupings: { rows: [{ field: 'stage' }], columns: [] }, aggregates: [{ op: 'count' }] });
    expect(bad.status).toBe(400);

    const matrix = await A.post('/reports', {
      name: 'Stage by month', type: 'MATRIX', objectId,
      groupings: { rows: [{ field: 'stage' }], columns: [{ field: 'closeDate', granularity: 'month' }] }, aggregates: [{ op: 'count' }],
    });
    expect(matrix.status).toBe(201);
    const run = await A.post(`/reports/${matrix.body.data.id}/run`);
    expect(run.body.data.type).toBe('MATRIX');
    expect(run.body.data.grandTotals).toEqual([5]);

    const tab = await A.post('/reports', { name: 'All deals', type: 'TABULAR', objectId, columns: ['name', 'stage', 'amount'] });
    const csv = await A.get(`/reports/${tab.body.data.id}/export?format=csv`);
    expect(csv.status).toBe(200);
    const rows = parseCsv(csv.text);
    expect(rows[0]).toEqual(['Name', 'Stage', 'Amount']);
    expect(rows).toHaveLength(6);
    expect(rows.some((r) => r[1] === 'Won' && r[2] === '300.00 NGN')).toBe(true);

    const xlsx = await A.get(`/reports/${tab.body.data.id}/export?format=xlsx`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const pdf = await A.get(`/reports/${tab.body.data.id}/export?format=pdf`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('scheduled delivery sends the rendered report through the Mailer', async () => {
    const objectId = (await A.get('/views?object=opportunity')).body.data[0].objectId;
    const rep = await A.post('/reports', { name: 'Scheduled', type: 'TABULAR', objectId, columns: ['name'] });
    expect((await A.post('/report-schedules', { targetType: 'REPORT', targetId: rep.body.data.id, cron: 'nope', recipients: ['a@x.com'] })).status).toBe(400);
    const s = await A.post('/report-schedules', { targetType: 'REPORT', targetId: rep.body.data.id, cron: '0 8 * * 1', tz: 'Africa/Lagos', recipients: ['boss@example.com'], format: 'XLSX' });
    expect(s.status).toBe(201);
    expect((await A.post(`/report-schedules/${s.body.data.id}/send`)).status).toBe(204);
    const mailer = app.get<LogMailer>(MAILER);
    const sent = mailer.sent.at(-1)!;
    expect(sent.to).toEqual(['boss@example.com']);
    expect(sent.attachments![0]!.filename).toBe('Scheduled.xlsx');
    expect((await A.delete(`/report-schedules/${s.body.data.id}`)).status).toBe(204);
  });
});

describe('export', () => {
  it('runs an async job, reports progress and serves a signed download', async () => {
    const created = await A.post('/exports', { object: 'opportunity', format: 'CSV', columns: ['name', 'stage'], filter: { stage: { eq: 'WON' } } });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    const job = await wait(async () => {
      const j = (await A.get(`/exports/${id}`)).body.data;
      return j.status === 'DONE' || j.status === 'FAILED' ? j : undefined;
    });
    expect(job.status).toBe('DONE');
    expect(job.processed).toBe(2);

    const url = (await A.get(`/exports/${id}/download-url`)).body.data.url as string;
    const file = await request(app.getHttpServer()).get(url); // no auth header: the link is signed
    expect(file.status).toBe(200);
    expect(parseCsv(file.text)).toEqual(expect.arrayContaining([['Name', 'Stage'], ['Deal 2', 'Won'], ['Deal 3', 'Won']]));
    expect(parseCsv(file.text)).toHaveLength(3);
    expect((await request(app.getHttpServer()).get(url.replace(/sig=[^&]+/, 'sig=AAAA'))).status).toBe(403);
    expect((await B.get(`/exports/${id}`)).status).toBe(404);
  });

  it('streams progress over SSE', async () => {
    const created = await A.post('/exports', { object: 'opportunity', format: 'XLSX' });
    const res = await A.get(`/exports/${created.body.data.id}/progress`).buffer(true).parse((r, cb) => { let t = ''; r.on('data', (d) => (t += d)); r.on('end', () => cb(null, t)); });
    expect(String(res.body)).toContain('event: done');
  });

  it('requires the EXPORT_CSV permission and supports single-record export', async () => {
    await strip();
    const m = api(app, memberToken, a.slug);
    expect((await m.post('/exports', { object: 'opportunity' })).status).toBe(403);
    const first = (await A.get('/records/opportunity?limit=1')).body.data[0];
    const one = await A.get(`/records-export/opportunity/${first.id}?format=csv`);
    expect(one.status).toBe(200);
    expect(parseCsv(one.text)[0]).toContain('Name');
    expect((await A.get(`/records-export/opportunity/${first.id}`)).body.data.id).toBe(first.id);
  });
});

describe('import', () => {
  const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.map((c) => (/[,"\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n'));

  it('uploads, maps, validates, imports with dedup and returns rejected rows', async () => {
    const people = csv([
      ['First Name', 'Last Name', 'Email', 'City'],
      ['Ada', 'Obi', 'ada@example.com', 'Lagos'],
      ['Bola', 'Ade', 'bola@example.com', 'Abuja'],
      ['Ada', 'Obi', 'ADA@example.com', 'Kano'],
      ['Bad', 'Row', 'not-an-email', 'X'],
    ]);
    const up = await request(app.getHttpServer()).post('/api/v1/imports').set('Authorization', `Bearer ${a.token}`).set('X-Kasuwa-Tenant', a.slug)
      .field('object', 'person').attach('file', people, 'people.csv');
    expect(up.status).toBe(201);
    const id = up.body.data.id;

    const pre = (await A.get(`/imports/${id}/preview`)).body.data;
    expect(pre.header).toEqual(['First Name', 'Last Name', 'Email', 'City']);
    expect(pre.suggestedMapping.map((m: { target: string }) => m.target)).toEqual(['name.firstName', 'name.lastName', 'emails.primaryEmail', 'city']);

    const cfg = await A.raw('put' as never, `/imports/${id}/config`).send({ headerRow: 1, mapping: pre.suggestedMapping, options: { dedup: 'skip', matchOn: ['emails.primaryEmail'] } });
    expect(cfg.status).toBe(200);

    const v = (await A.post(`/imports/${id}/validate`)).body.data;
    expect(v).toMatchObject({ checked: 4, valid: 3, invalid: 1 });

    expect((await A.post(`/imports/${id}/start`)).status).toBe(202);
    const job = await wait(async () => {
      const j = (await A.get(`/imports/${id}`)).body.data;
      return j.status === 'DONE' || j.status === 'FAILED' ? j : undefined;
    });
    expect(job).toMatchObject({ status: 'DONE', totalRows: 4, processedRows: 4, createdRows: 2, skippedRows: 1, errorRows: 1 });

    const list = (await A.get('/records/person?limit=50')).body.data as { city: string }[];
    expect(list.map((p) => p.city).sort()).toEqual(['Abuja', 'Lagos']);
    const rej = parseCsv((await A.get(`/imports/${id}/rejected`)).text);
    expect(rej[0]).toEqual(['First Name', 'Last Name', 'Email', 'City', 'Row', 'Error']);
    expect(rej[1]![5]).toMatch(/valid email/);
    expect(rej[1]![4]).toBe('5');
  });

  it('updates existing records in update mode and saves mapping templates', async () => {
    const f = csv([['Email', 'City'], ['ada@example.com', 'Port Harcourt']]);
    const up = await request(app.getHttpServer()).post('/api/v1/imports').set('Authorization', `Bearer ${a.token}`).set('X-Kasuwa-Tenant', a.slug)
      .field('object', 'person').attach('file', f, 'upd.csv');
    const id = up.body.data.id;
    const mapping = [{ column: 0, target: 'emails.primaryEmail' }, { column: 1, target: 'city' }];
    await A.raw('put' as never, `/imports/${id}/config`).send({ headerRow: 1, mapping, options: { dedup: 'update', matchOn: ['emails.primaryEmail'] } });
    await A.post(`/imports/${id}/start`);
    const job = await wait(async () => {
      const j = (await A.get(`/imports/${id}`)).body.data;
      return j.status === 'DONE' || j.status === 'FAILED' ? j : undefined;
    });
    expect(job).toMatchObject({ status: 'DONE', updatedRows: 1, createdRows: 0 });
    const ada = (await A.get('/records/person?limit=50')).body.data.find((p: { emails: { primaryEmail: string } }) => p.emails.primaryEmail === 'ada@example.com');
    expect(ada.city).toBe('Port Harcourt');

    const objectId = up.body.data.objectId;
    const t = await A.post('/import-templates', { objectId, name: 'By email', mapping: [{ header: 'Email', target: 'emails.primaryEmail' }] });
    expect(t.status).toBe(201);
    expect((await A.get(`/import-templates?objectId=${objectId}`)).body.data).toHaveLength(1);
  });

  it('rejects unsupported files and users without IMPORT_CSV', async () => {
    await strip();
    const r = await request(app.getHttpServer()).post('/api/v1/imports').set('Authorization', `Bearer ${memberToken}`).set('X-Kasuwa-Tenant', a.slug)
      .field('object', 'person').attach('file', Buffer.from('a'), 'x.csv');
    expect(r.status).toBe(403);
    const bad = await request(app.getHttpServer()).post('/api/v1/imports').set('Authorization', `Bearer ${a.token}`).set('X-Kasuwa-Tenant', a.slug)
      .field('object', 'person').attach('file', Buffer.from('a'), 'x.exe');
    expect(bad.status).toBeGreaterThanOrEqual(400);
  });
});

describe('bulk operations', () => {
  it('updates by ids and by filter, deletes and restores', async () => {
    const all = (await A.get('/records/opportunity?limit=50')).body.data as { id: string; stage: string }[];
    const lost = all.find((r) => r.stage === 'LOST')!;
    const one = await A.post('/bulk/opportunity/update', { ids: [lost.id], set: { stage: 'QUALIFICATION' } });
    expect(one.body.data).toMatchObject({ matched: 1, succeeded: 1 });
    const byFilter = await A.post('/bulk/opportunity/update', { filter: { stage: { eq: 'WON' } }, set: { stage: 'NEGOTIATION' } });
    expect(byFilter.body.data).toMatchObject({ matched: 2, succeeded: 2 });
    const failing = await A.post('/bulk/opportunity/update', { ids: [lost.id], set: { stage: 'NOT_AN_OPTION' } });
    expect(failing.body.data.failed).toHaveLength(1);

    expect((await A.post('/bulk/opportunity/delete', { filter: { stage: { eq: 'NEGOTIATION' } } })).body.data.succeeded).toBe(2);
    expect((await A.get('/records/opportunity?limit=50')).body.data).toHaveLength(3);
    const trashed = (await A.get('/records/opportunity?limit=50&withDeleted=true')).body.data.filter((r: { deletedAt: string | null }) => r.deletedAt);
    const restored = await A.post('/bulk/opportunity/restore', { ids: trashed.map((r: { id: string }) => r.id) });
    expect(restored.body.data.succeeded).toBe(2);
    expect((await A.get('/records/opportunity?limit=50')).body.data).toHaveLength(5);
    expect((await A.post('/bulk/opportunity/update', { set: { stage: 'WON' } })).status).toBe(400);
    expect(await readFile(__filename).then((b) => b.length)).toBeGreaterThan(0);
  });
});
