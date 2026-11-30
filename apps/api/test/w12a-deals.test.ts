import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, row } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let db: DbService;

const money = (n: number) => ({ amountMinor: String(n * 100), currencyCode: 'NGN' });
type Stage = { key: string; name: string; type: string; requiredFields: string[] };
const fields = (res: { body: { errors?: { field: string }[] } }) => (res.body.errors ?? []).map((e) => e.field);

beforeAll(async () => {
  app = await startApp();
  db = app.get(DbService);
  t = await signup(app);
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

describe('deal labels', () => {
  it('ships Deal labels and keeps the API names', async () => {
    const objs = (await A.get('/metadata/objects')).body.data as { apiName: string; labelSingular: string; labelPlural: string }[];
    const get = (n: string) => objs.find((o) => o.apiName === n);
    expect(get('opportunity')).toMatchObject({ labelSingular: 'Deal', labelPlural: 'Deals' });
    expect(get('opportunityProduct')).toMatchObject({ labelSingular: 'Deal product', labelPlural: 'Deal products' });
    expect(get('opportunitySplit')).toMatchObject({ labelSingular: 'Deal split' });
  });

  it('the migration relabels default labels only and keeps an admin rename', async () => {
    const ctx = systemContext(t.tenantId);
    await db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update object_metadata set label_singular = 'Opportunity', label_plural = 'Opportunities' where api_name = 'opportunity'`);
      await tx.execute(sql`update object_metadata set label_singular = 'Gig', label_plural = 'Gigs' where api_name = 'opportunitySplit'`);
      await tx.execute(sql`update field_metadata set label = 'Opportunity' where api_name = 'opportunityId' and object_id = (select id from object_metadata where api_name = 'opportunityProduct')`);
    });
    const file = readFileSync(resolve(__dirname, '../../../db/migrations/20261205010000_w12a_deals_labels.sql'), 'utf8');
    await db.withTenantTx(ctx, (tx) => tx.execute(sql.raw(file)));
    const after = await db.withTenantTx(ctx, async (tx) => ({
      opp: await row<{ s: string; p: string }>(tx, sql`select label_singular s, label_plural p from object_metadata where api_name = 'opportunity'`),
      split: await row<{ s: string }>(tx, sql`select label_singular s from object_metadata where api_name = 'opportunitySplit'`),
      field: await row<{ l: string }>(tx, sql`select label l from field_metadata where api_name = 'opportunityId' and object_id = (select id from object_metadata where api_name = 'opportunityProduct')`),
    }));
    expect(after.opp).toMatchObject({ s: 'Deal', p: 'Deals' });
    expect(after.split!.s).toBe('Gig');
    expect(after.field!.l).toBe('Deal');
  });
});

describe('required fields per stage', () => {
  let pipelineId: string;
  const stagesBody = (req: Record<string, string[]>) => ({
    stages: [
      { key: 'NEW', name: 'New', probability: 10 },
      { key: 'QUOTED', name: 'Quoted', probability: 50, requiredFields: req.QUOTED },
      { key: 'SIGNED', name: 'Signed', probability: 90, requiredFields: req.SIGNED },
      { key: 'WON', name: 'Won', type: 'WON' },
      { key: 'LOST', name: 'Lost', type: 'LOST', requiredFields: ['closeDate'] },
    ],
  });

  it('stores requirements per stage and returns them with the pipeline', async () => {
    const res = await A.post('/sales/pipelines', { name: 'Gated', ...stagesBody({ QUOTED: ['amount', 'closeDate'], SIGNED: ['companyId'] }) });
    expect(res.status).toBe(201);
    pipelineId = res.body.data.id;
    const st = res.body.data.stages as Stage[];
    expect(st.find((s) => s.key === 'QUOTED')!.requiredFields).toEqual(['amount', 'closeDate']);
    expect(st.find((s) => s.key === 'NEW')!.requiredFields).toEqual([]);
  });

  it('rejects unknown, system and stage fields', async () => {
    const bad = await A.put(`/sales/pipelines/${pipelineId}/stages`, stagesBody({ QUOTED: ['nope'], SIGNED: ['stage', 'createdAt'] }));
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body.errors)).toContain('nope');
  });

  it('keeps requirements when an older editor replaces stages without them', async () => {
    const res = await A.put(`/sales/pipelines/${pipelineId}/stages`, {
      stages: [{ key: 'NEW', name: 'New' }, { key: 'QUOTED', name: 'Quoted' }, { key: 'SIGNED', name: 'Signed' }, { key: 'WON', name: 'Won', type: 'WON' }, { key: 'LOST', name: 'Lost', type: 'LOST' }],
    });
    expect(res.status).toBe(200);
    expect((res.body.data.stages as Stage[]).find((s) => s.key === 'QUOTED')!.requiredFields).toEqual(['amount', 'closeDate']);
    expect((res.body.data.stages as Stage[]).find((s) => s.key === 'LOST')!.requiredFields).toEqual(['closeDate']);
  });

  it('rejects a forward move with the missing field names (422, problem envelope)', async () => {
    const opp = await A.post('/records/opportunity', { name: 'Gate me', pipelineId });
    expect(opp.status).toBe(201);
    const res = await A.patch(`/records/opportunity/${opp.body.data.id}`, { stage: 'QUOTED', amount: money(500) });
    expect(res.status).toBe(422);
    expect(res.headers['content-type']).toMatch(/problem\+json/);
    expect(res.body.type).toMatch(/stage-requirements$/);
    expect(res.body.errors).toEqual([{ field: 'closeDate', message: 'Required to enter Quoted' }]);
    const still = await A.get(`/records/opportunity/${opp.body.data.id}`);
    expect(still.body.data.stage).toBe('NEW');
  });

  it('allows the move once the fields are in the same write or already stored', async () => {
    const opp = await A.post('/records/opportunity', { name: 'Ready', pipelineId, amount: money(900) });
    const ok = await A.patch(`/records/opportunity/${opp.body.data.id}`, { stage: 'QUOTED', closeDate: '2027-01-15' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.stage).toBe('QUOTED');
    const skip = await A.patch(`/records/opportunity/${opp.body.data.id}`, { stage: 'SIGNED' });
    expect(skip.status).toBe(422);
    expect(fields(skip)).toEqual(['companyId']);
  });

  it('never blocks moving back, or to Lost', async () => {
    const opp = await A.post('/records/opportunity', { name: 'Back', pipelineId, amount: money(10), closeDate: '2027-01-15' });
    expect((await A.patch(`/records/opportunity/${opp.body.data.id}`, { stage: 'QUOTED' })).status).toBe(200);
    expect((await A.patch(`/records/opportunity/${opp.body.data.id}`, { stage: 'NEW' })).status).toBe(200);
    const bare = await A.post('/records/opportunity', { name: 'Bare', pipelineId });
    const lost = await A.patch(`/records/opportunity/${bare.body.data.id}`, { stage: 'LOST', winLossReason: 'PRICE' });
    expect(lost.status).toBe(200);
  });

  it('does not block edits to a deal that is already in the stage', async () => {
    const opp = await A.post('/records/opportunity', { name: 'Grand', pipelineId, amount: money(10), closeDate: '2027-01-15' });
    await A.patch(`/records/opportunity/${opp.body.data.id}`, { stage: 'QUOTED' });
    await db.withTenantTx(systemContext(t.tenantId), (tx) => tx.execute(sql`update opportunity set close_date = null where id = ${opp.body.data.id}::uuid`));
    expect((await A.patch(`/records/opportunity/${opp.body.data.id}`, { name: 'Grand 2' })).status).toBe(200);
  });

  it('enforces on create and on batch create into a gated stage', async () => {
    const create = await A.post('/records/opportunity', { name: 'Direct', pipelineId, stage: 'QUOTED' });
    expect(create.status).toBe(422);
    expect(fields(create)).toEqual(['amount', 'closeDate']);
    const batch = await A.post('/records/opportunity/batch', { records: [{ name: 'Batch ok', pipelineId }, { name: 'Batch gated', pipelineId, stage: 'QUOTED' }] });
    expect(batch.status).toBeGreaterThanOrEqual(400);
    const found = await A.get('/records/opportunity?filter=' + encodeURIComponent(JSON.stringify({ name: { in: ['Batch ok', 'Batch gated'] } })));
    expect(found.body.data).toHaveLength(0);
  });
});
