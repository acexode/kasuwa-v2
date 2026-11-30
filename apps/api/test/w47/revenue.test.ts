import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { SCORING_PORT, type ScoringPort } from '../../src/modules/insights/ports';
import { WarehouseService } from '../../src/modules/insights/warehouse.service';
import { createDriver, type WarehouseDriver } from '../../src/modules/insights/warehouse.drivers';
import { TERRITORY_PORT, type TerritoryPort } from '../../src/modules/territories/ports';
import { addMember, addProgramme, api, drainEvents, rand, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let db: DbService;
const money = (n: number) => ({ amountMinor: n, currencyCode: 'NGN' });
const today = new Date();
const iso = (d: Date) => d.toISOString().slice(0, 10);
const inDays = (n: number) => iso(new Date(today.getTime() + n * 86_400_000));

type Member = Awaited<ReturnType<typeof addMember>>;
let rep: Member;
let mgr: Member;
let plain: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  db = app.get(DbService);
  t = await signup(app);
  A = api(app, t.token, t.slug);
  rep = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
  mgr = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
  plain = api(app, rep.token, t.slug);
});

afterAll(async () => {
  await app.close();
});

const sys = () => systemContext(t.tenantId);
const create = async (object: string, body: object) => {
  const r = await A.post(`/records/${object}`, body);
  if (r.status !== 201) throw new Error(`create ${object} failed: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.data.id as string;
};

describe('territories', () => {
  let model: string;
  let lagos: string;
  let abuja: string;
  let acmeId: string;
  let personId: string;
  let oppId: string;
  let kanoId: string;

  it('creates a model and a territory hierarchy with rules, and rejects bad hierarchy or rules', async () => {
    model = await create('territoryModel', { name: 'FY27 plan' });
    const ng = await create('territory', { name: 'Nigeria', modelId: model, criteria: { 'address.country': { eq: 'NG' } } });
    lagos = await create('territory', { name: 'Lagos', modelId: model, parentId: ng, criteria: { 'address.state': { eq: 'Lagos' } } });
    abuja = await create('territory', { name: 'Abuja', modelId: model, parentId: ng, criteria: { 'address.state': { eq: 'FCT' } } });
    const cycle = await A.patch(`/records/territory/${ng}`, { parentId: lagos });
    expect(cycle.status).toBe(422);
    const badRule = await A.post('/records/territory', { name: 'Bad', modelId: model, criteria: { and: 'nope' } });
    expect(badRule.status).toBe(422);
    const otherModel = await create('territoryModel', { name: 'Other' });
    const crossModel = await A.post('/records/territory', { name: 'X', modelId: otherModel, parentId: ng });
    expect(crossModel.status).toBe(422);
    const direct = await A.patch(`/records/territoryModel/${model}`, { status: 'ACTIVE' });
    expect(direct.status).toBe(422);
  });

  it('activation assigns accounts by rule, and contacts and opportunities follow their account', async () => {
    acmeId = await create('company', { name: 'Acme', address: { state: 'Lagos', country: 'NG' } });
    await create('company', { name: 'Beta', address: { state: 'FCT', country: 'NG' } });
    kanoId = await create('company', { name: 'Kano Ltd', address: { state: 'Kano', country: 'NG' } });
    await create('company', { name: 'Nowhere' });
    personId = await create('person', { name: { firstName: 'Ada', lastName: 'O' }, companyId: acmeId });
    oppId = await create('opportunity', { name: 'Acme deal', companyId: acmeId, amount: money(1_000_000) });

    const act = await A.post(`/territory-models/${model}/activate`);
    expect(act.status).toBe(200);
    expect(act.body.data.stats.accounts).toBeGreaterThanOrEqual(4);
    expect(act.body.data.stats.assignedAccounts).toBe(3);

    const forAcme = await A.get(`/records/company/${acmeId}/territories`);
    expect(forAcme.body.data).toHaveLength(1);
    expect(forAcme.body.data[0].path).toEqual(['Nigeria', 'Lagos']);
    expect((await A.get(`/records/person/${personId}/territories`)).body.data[0].territoryId).toBe(lagos);
    expect((await A.get(`/records/opportunity/${oppId}/territories`)).body.data[0].territoryId).toBe(lagos);
    // Kano matches only the country-level territory.
    expect((await A.get(`/records/company/${kanoId}/territories`)).body.data[0].name).toBe('Nigeria');
  });

  it('re-assigns automatically when an account changes, and on demand', async () => {
    await A.patch(`/records/company/${kanoId}`, { address: { state: 'Lagos', country: 'NG' } });
    await drainEvents(app);
    expect((await A.get(`/records/company/${kanoId}/territories`)).body.data[0].territoryId).toBe(lagos);
    // Corrupt an assignment, then re-run on demand: it is repaired and reported.
    await db.withTenantTx(sys(), (tx) => tx.execute(sql`delete from territory_assignment where record_id = ${acmeId}`));
    const rerun = await A.post(`/territory-models/${model}/reassign`);
    expect(rerun.body.data.added).toBeGreaterThanOrEqual(1);
    expect((await A.get(`/records/company/${acmeId}/territories`)).body.data).toHaveLength(1);
  });

  it('keeps manual assignments across re-runs, supports dry runs, member roles, clones and the port', async () => {
    const manual = await A.raw('put', `/records/company/${kanoId}/territories/${abuja}`);
    expect(manual.status).toBe(200);
    await A.post(`/territory-models/${model}/reassign`);
    const terrs = (await A.get(`/records/company/${kanoId}/territories`)).body.data.map((x: { territoryId: string }) => x.territoryId);
    expect(terrs).toEqual(expect.arrayContaining([abuja, lagos]));

    const dry = await A.post(`/territory-models/${model}/reassign?dryRun=true`);
    expect(dry.body.data.added).toBe(0);

    expect((await A.raw('put', `/territories/${lagos}/members/${t.memberId}`).send({ role: 'OWNER' })).status).toBe(200);
    expect((await A.get(`/territories/${lagos}/members`)).body.data).toEqual([{ memberId: t.memberId, role: 'OWNER' }]);
    expect((await api(app, rep.token, t.slug).raw('put', `/territories/${lagos}/members/${t.memberId}`).send({ role: 'X' })).status).toBe(403);

    const clone = await A.post(`/territory-models/${model}/clone`, { name: 'What-if' });
    expect(clone.status).toBe(201);
    const cloned = await A.post('/records/territory/query', { filter: { modelId: { eq: clone.body.data.id } } });
    expect(cloned.body.data).toHaveLength(3);

    const port = app.get<TerritoryPort>(TERRITORY_PORT);
    const hit = await port.resolve(sys(), { object: 'lead', record: { country: 'NG', state: 'FCT' } });
    expect(hit.map((h) => h.name)).toEqual(['Abuja']);
    expect(await port.resolve(sys(), { object: 'lead', record: { country: 'GH' } })).toEqual([]);
    expect(await port.members(sys(), lagos)).toHaveLength(1);
  });

  it('only revenue admins may activate, and a model can be re-activated after another', async () => {
    expect((await plain.post(`/territory-models/${model}/activate`)).status).toBe(403);
    const next = await create('territoryModel', { name: 'Next' });
    expect((await A.post(`/territory-models/${next}/activate`)).status).toBe(200);
    expect((await A.get(`/records/territoryModel/${model}`)).body.data.status).toBe('ARCHIVED');
    expect((await A.post(`/territory-models/${model}/activate`)).status).toBe(409);
  });
});

describe('fiscal calendars and forecasting', () => {
  let q4: string;
  let roleMgr: string;
  let roleRep: string;
  const closeIn = inDays(5);

  it('generates fiscal periods and finds the current quarter', async () => {
    const put = await A.raw('put', '/fiscal/calendar').send({ kind: 'STANDARD', startMonth: 1, years: [today.getUTCFullYear()] });
    expect(put.status).toBe(200);
    expect(put.body.data.periods).toBe(17);
    expect((await plain.raw('put', '/fiscal/calendar').send({ kind: 'STANDARD', startMonth: 1, years: [2030] })).status).toBe(403);
    const cur = await A.get('/fiscal/current?kind=QUARTER');
    expect(cur.body.data.startsOn <= iso(today) && iso(today) <= cur.body.data.endsOn).toBe(true);
    // Re-generating keeps ids (quotas survive) and a bad custom calendar is rejected.
    const again = await A.raw('put', '/fiscal/calendar').send({ kind: 'STANDARD', startMonth: 1, years: [today.getUTCFullYear()] });
    expect(again.status).toBe(200);
    expect((await A.get('/fiscal/current?kind=QUARTER')).body.data.id).toBe(cur.body.data.id);
    const bad = await A.raw('put', '/fiscal/calendar').send({ kind: 'CUSTOM', periods: [{ fiscalYear: 2031, kind: 'QUARTER', number: 1, name: 'x', startsOn: '2031-03-01', endsOn: '2031-01-01' }] });
    expect(bad.status).toBe(400);
    q4 = cur.body.data.id;
    // Use a period that certainly contains our deals' close date (5 days out may fall in the next quarter near a boundary).
    const containing = (await A.get(`/fiscal/periods?kind=QUARTER&year=${today.getUTCFullYear()}`)).body.data.find((p: { startsOn: string; endsOn: string }) => p.startsOn <= closeIn && closeIn <= p.endsOn);
    if (containing) q4 = containing.id;
  });

  it('rolls deals up the role hierarchy with quotas, attainment, adjustments and history', async () => {
    roleMgr = (await A.post('/roles', { label: `Sales manager ${rand(2)}` })).body.data.id;
    roleRep = (await A.post('/roles', { label: `Sales rep ${rand(2)}`, parentRoleId: roleMgr })).body.data.id;
    await db.withTenantTx(sys(), async (tx) => {
      for (const [m, r] of [[mgr.memberId, roleMgr], [rep.memberId, roleRep]] as const) {
        await tx.execute(sql`delete from role_assignment where target_type = 'member' and target_id = ${m}`);
        await tx.execute(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${t.tenantId}, ${r}, 'member', ${m})`);
      }
    });
    await create('opportunity', { name: 'Won A', stage: 'WON', winLossReason: 'OTHER', amount: money(400_000), closeDate: closeIn, ownerId: rep.memberId });
    await create('opportunity', { name: 'Commit B', stage: 'NEGOTIATION', amount: money(300_000), closeDate: closeIn, ownerId: rep.memberId });
    await create('opportunity', { name: 'Mgr deal', stage: 'WON', winLossReason: 'OTHER', amount: money(100_000), closeDate: closeIn, ownerId: mgr.memberId });
    await create('opportunity', { name: 'Lost', stage: 'LOST', winLossReason: 'OTHER', amount: money(9_999_999), closeDate: closeIn, ownerId: rep.memberId });
    await create('quota', { name: 'Rep quota', ownerType: 'USER', ownerId: rep.memberId, periodId: q4, amountMinor: 1_000_000 });

    const f = await A.get(`/forecast?periodId=${q4}`);
    expect(f.status).toBe(200);
    const row = (id: string) => f.body.data.rows.find((r: { memberId: string }) => r.memberId === id);
    expect(row(rep.memberId).own).toMatchObject({ CLOSED: 400_000, COMMIT: 300_000 });
    expect(row(rep.memberId).attainmentPct).toBe(40);
    expect(row(mgr.memberId).rollup).toMatchObject({ CLOSED: 500_000, COMMIT: 300_000 });
    expect(row(mgr.memberId).forecast).toMatchObject({ CLOSED: 500_000, COMMIT: 800_000 });
    expect(row(mgr.memberId).quota).toBe(1_000_000); // derived from the team
    expect(row(mgr.memberId).quotaDerived).toBe(true);

    const drill = await A.get(`/forecast/drilldown?periodId=${q4}&memberId=${mgr.memberId}&includeTeam=true&category=COMMIT`);
    expect(drill.body.data.map((d: { name: string }) => d.name).sort()).toEqual(['Commit B', 'Mgr deal', 'Won A']);
    const own = await A.get(`/forecast/drilldown?periodId=${q4}&memberId=${mgr.memberId}`);
    expect(own.body.data.map((d: { name: string }) => d.name)).toEqual(['Mgr deal']);

    const adj = await A.post('/forecast/adjustments', { periodId: q4, memberId: mgr.memberId, category: 'COMMIT', amountMinor: 450_000, note: 'Deal slipped' });
    expect(adj.status).toBe(201);
    await A.post('/forecast/adjustments', { periodId: q4, memberId: mgr.memberId, category: 'COMMIT', amountMinor: 500_000 });
    const after = (await A.get(`/forecast?periodId=${q4}`)).body.data.rows.find((r: { memberId: string }) => r.memberId === mgr.memberId);
    expect(after.adjusted.COMMIT).toBe(500_000);
    expect(after.adjustedCategories).toEqual(['COMMIT']);
    const hist = await A.get(`/forecast/adjustments?periodId=${q4}&memberId=${mgr.memberId}`);
    expect(hist.body.data.map((h: { amountMinor: number; previousMinor: number }) => [h.previousMinor, h.amountMinor])).toEqual([[450_000, 500_000], [300_000, 450_000]]);
    expect((await plain.post('/forecast/adjustments', { periodId: q4, memberId: mgr.memberId, category: 'COMMIT', amountMinor: 1 })).status).toBe(403);

    const terr = await A.get(`/forecast?periodId=${q4}&view=territory`);
    expect(terr.status).toBe(200);
    expect((await A.get(`/forecast?periodId=${q4}&view=bogus`)).status).toBe(400);
  });

  it('lets a stage map and fields be configured by revenue admins only', async () => {
    expect((await A.raw('put', '/forecast/settings').send({ stageMap: { PROPOSAL: 'COMMIT' } })).body.data.stageMap.PROPOSAL).toBe('COMMIT');
    expect((await plain.raw('put', '/forecast/settings').send({ stageMap: {} })).status).toBe(403);
    expect((await A.raw('put', '/forecast/settings').send({ stageMap: { PROPOSAL: 'BEST_CASE' } })).status).toBe(200);
  });
});

describe('scoring, suggestions and anomalies', () => {
  let oppId: string;

  it('scores a deal with reasons and an explanation from the (mock) gateway, and serves SCORING_PORT', async () => {
    oppId = await create('opportunity', { name: 'Score me', stage: 'PROPOSAL', amount: money(2_000_000), closeDate: inDays(20) });
    const r = await A.post(`/records/opportunity/${oppId}/score`);
    expect(r.status).toBe(200);
    expect(r.body.data.score).toBeGreaterThan(0);
    expect(r.body.data.reasons.length).toBeGreaterThan(3);
    expect(typeof r.body.data.explanation).toBe('string');
    expect(r.body.data.explanation.length).toBeGreaterThan(5);
    expect((await A.get(`/records/opportunity/${oppId}/score`)).body.data.score).toBe(r.body.data.score);

    const port = app.get<ScoringPort>(SCORING_PORT);
    const viaPort = await port.getScore(sys(), 'opportunity', oppId);
    expect(viaPort).toMatchObject({ kind: 'DEAL', score: r.body.data.score });
    expect(await port.getScore(sys(), 'note', oppId)).toBeNull();
    expect(await port.getScore(sys(), 'opportunity', '00000000-0000-4000-8000-000000000009')).toBeNull();
  });

  it('rescores in bulk, ranks the top records, and supports tenant weights', async () => {
    const bulk = await A.post('/scoring/opportunity/rescore');
    expect(bulk.body.data.scored).toBeGreaterThanOrEqual(2);
    const top = await A.get('/scoring/opportunity/top?limit=3');
    const scores = top.body.data.map((x: { score: number }) => x.score);
    expect(scores).toEqual([...scores].sort((a: number, b: number) => b - a));
    expect(top.body.data[0].record.name).toBeTruthy();
    const cfg = await A.raw('put', '/scoring/config/opportunity').send({ weights: { stage: 80 } });
    expect(cfg.status).toBe(200);
    expect((await A.raw('put', '/scoring/config/opportunity').send({ weights: { nonsense: 1 } })).status).toBe(400);
    expect((await A.raw('put', '/scoring/config/opportunity').send({ weights: {}, gradeThresholds: { A: 10, B: 50, C: 20 } })).status).toBe(400);
    expect((await plain.raw('put', '/scoring/config/opportunity').send({ weights: {} })).status).toBe(403);
    expect((await A.post('/records/note/00000000-0000-4000-8000-000000000009/score')).status).toBe(400);
    await A.raw('put', '/scoring/config/opportunity').send({ weights: {} });
  });

  it('suggests next-best actions on the record', async () => {
    const stale = await create('opportunity', { name: 'No contact', stage: 'PROPOSAL', closeDate: iso(new Date(today.getTime() - 10 * 86_400_000)) });
    const s = await A.get(`/records/opportunity/${stale}/suggestions`);
    expect(s.body.data.actions.map((a: { id: string }) => a.id)).toEqual(expect.arrayContaining(['deal.update-close-date', 'deal.add-contact', 'deal.set-amount']));
    expect(s.body.data.score.score).toBeGreaterThanOrEqual(0);
  });

  it('raises a pipeline-drop anomaly once per day, notifies revenue admins, and can acknowledge it', async () => {
    await db.withTenantTx(sys(), (tx) => tx.execute(sql`insert into pipeline_snapshot (tenant_id, taken_at, open_amount_minor, open_count) values (${t.tenantId}, now() - interval '7 days', 999999999999, 40)`));
    const scan = await A.post('/anomalies/scan');
    expect(scan.body.data.raised.map((r: { kind: string }) => r.kind)).toContain('PIPELINE_DROP');
    const again = await A.post('/anomalies/scan');
    expect(again.body.data.raised.map((r: { kind: string }) => r.kind)).not.toContain('PIPELINE_DROP');
    const list = await A.get('/anomalies');
    const alert = list.body.data.find((a: { kind: string }) => a.kind === 'PIPELINE_DROP');
    expect(alert.severity).toBe('CRITICAL');
    const notes = await A.get('/notifications');
    expect(JSON.stringify(notes.body)).toContain('Open pipeline is down');
    expect((await plain.get('/anomalies')).status).toBe(403);
    expect((await A.post(`/anomalies/${alert.id}/acknowledge`)).status).toBe(200);
    expect((await A.post(`/anomalies/${alert.id}/acknowledge`)).status).toBe(404);
    expect((await A.get('/anomalies')).body.data.find((a: { id: string }) => a.id === alert.id)).toBeUndefined();
  });

  it('flags a member who exported a lot of rows', async () => {
    const obj = await db.withTenantTx(sys(), async (tx) => (await tx.execute(sql`select id from object_metadata where api_name = 'company'`)).rows[0] as { id: string });
    await db.withTenantTx(sys(), (tx) => tx.execute(sql`insert into export_job (tenant_id, member_id, object_id, format, status, total, processed) values (${t.tenantId}, ${rep.memberId}, ${obj.id}, 'CSV', 'DONE', 9000, 9000)`));
    const scan = await A.post('/anomalies/scan');
    const hit = scan.body.data.raised.find((r: { kind: string }) => r.kind === 'MASS_EXPORT');
    expect(hit.subjectMemberId).toBe(rep.memberId);
  });
});

describe('natural-language reports and data quality', () => {
  it('answers "accounts by region" with a chart over readable data', async () => {
    const r = await A.post('/insights/ask', { question: 'accounts by region' });
    expect(r.status).toBe(200);
    expect(r.body.data.translation.request).toMatchObject({ object: 'company', groupBy: { field: 'address.state' } });
    expect(r.body.data.chart.points.map((p: { label: string }) => p.label)).toEqual(expect.arrayContaining(['Lagos', 'FCT']));
    const won = await A.post('/insights/translate', { question: 'deals won last quarter' });
    expect(JSON.stringify(won.body.data.request.filter)).toContain('WON');
    expect((await A.post('/insights/translate', { question: 'xyzzy plugh' })).status).toBe(400);
    expect((await A.post('/insights/translate', { question: 'a' })).status).toBe(400);
  });

  it('scores quality per record and per object and lists stale records', async () => {
    const id = await create('company', { name: 'Sparse' });
    const rec = await A.get(`/data-quality/records/company/${id}`);
    expect(rec.body.data.missing.length).toBeGreaterThan(0);
    const obj = await A.get('/data-quality/objects/company');
    expect(obj.body.data.records).toBeGreaterThan(3);
    expect(obj.body.data.weakestFields.length).toBeGreaterThan(0);
    const stale = await A.get('/data-quality/stale/company?days=1');
    expect(stale.body.data.count).toBe(0);
    expect((await A.get('/data-quality/stale/company?days=0')).status).toBe(400);
    await db.withTenantTx(sys(), (tx) => tx.execute(sql`update company set updated_at = now() - interval '400 days' where id = ${id}`));
    expect((await A.get('/data-quality/stale/company?days=180')).body.data.records.map((r: { id: string }) => r.id)).toContain(id);
  });

  it('mass-transfers ownership with a dry run, scope checks and a log', async () => {
    const a = await create('opportunity', { name: 'T1', ownerId: rep.memberId });
    const b = await create('opportunity', { name: 'T2', ownerId: rep.memberId });
    expect((await A.post('/data-quality/transfer', { object: 'opportunity', toOwnerId: mgr.memberId })).status).toBe(400); // no scope
    expect((await A.post('/data-quality/transfer', { object: 'opportunity', fromOwnerId: rep.memberId, toOwnerId: '00000000-0000-4000-8000-000000000009' })).status).toBe(400);
    expect((await plain.post('/data-quality/transfer', { object: 'opportunity', fromOwnerId: rep.memberId, toOwnerId: mgr.memberId })).status).toBe(403);
    const dry = await A.post('/data-quality/transfer', { object: 'opportunity', fromOwnerId: rep.memberId, toOwnerId: mgr.memberId, filter: { name: { startsWith: 'T' } }, dryRun: true });
    expect(dry.body.data).toMatchObject({ matched: 2, transferred: 0, dryRun: true });
    expect((await A.get(`/records/opportunity/${a}`)).body.data.ownerId).toBe(rep.memberId);
    const real = await A.post('/data-quality/transfer', { object: 'opportunity', fromOwnerId: rep.memberId, toOwnerId: mgr.memberId, filter: { name: { startsWith: 'T' } } });
    expect(real.body.data).toMatchObject({ matched: 2, transferred: 2, failed: [] });
    expect((await A.get(`/records/opportunity/${b}`)).body.data.ownerId).toBe(mgr.memberId);
    expect((await A.get('/data-quality/transfers')).body.data[0]).toMatchObject({ transferred: 2, dryRun: false });
  });
});

describe('gamification', () => {
  it('ranks members on a leaderboard and tracks targets and badges', async () => {
    const lb = await A.get('/gamification/leaderboard?metric=won_count&period=year');
    expect(lb.status).toBe(200);
    const ranks = lb.body.data.rows.map((r: { rank: number }) => r.rank);
    expect(ranks[0]).toBe(1);
    expect(lb.body.data.rows[0].name).toBeTruthy();
    expect((await A.get('/gamification/leaderboard?metric=bogus')).status).toBe(400);

    const target = await A.post('/gamification/targets', { memberId: rep.memberId, metric: 'won_count', targetValue: 4, startsOn: iso(new Date(today.getTime() - 400 * 86_400_000)), endsOn: inDays(30) });
    expect(target.status).toBe(201);
    const repApi = api(app, rep.token, t.slug);
    const me = await repApi.get('/gamification/me');
    expect(me.body.data.progress[0]).toMatchObject({ metric: 'won_count', targetValue: 4 });
    expect((await plain.post('/gamification/targets', { metric: 'won_count', targetValue: 1, startsOn: iso(today), endsOn: inDays(1) })).status).toBe(403);

    const badge = await A.post('/records/badge', { name: 'Closer', rule: { metric: 'won_count', threshold: 1, window: 'allTime' } });
    expect(badge.status).toBe(201);
    expect((await A.post('/records/badge', { name: 'Broken', rule: { metric: 'won_count', threshold: -1 } })).status).toBe(422);
    const ev = await A.post('/gamification/badges/evaluate');
    expect(ev.body.data.length).toBeGreaterThanOrEqual(1);
    expect((await A.post('/gamification/badges/evaluate')).body.data).toEqual([]); // each badge is awarded once
    expect((await repApi.get('/gamification/me')).body.data.badges[0].name).toBe('Closer');
  });

  it('runs contests: lifecycle rules, standings, and frozen results on finish', async () => {
    const past = new Date(today.getTime() - 3 * 86_400_000).toISOString();
    const ended = new Date(today.getTime() - 3600_000).toISOString();
    const id = await create('contest', { name: 'Sprint', metric: 'won_count', startsAt: past, endsAt: ended });
    expect((await A.patch(`/records/contest/${id}`, { status: 'FINISHED' })).status).toBe(422);
    expect((await A.patch(`/records/contest/${id}`, { winners: [] })).status).toBe(422);
    expect((await A.patch(`/records/contest/${id}`, { endsAt: past, startsAt: ended })).status).toBe(422);
    expect((await A.post(`/contests/${id}/start`)).status).toBe(200);
    expect((await A.post(`/contests/${id}/start`)).status).toBe(400);
    expect((await A.get(`/contests/${id}/standings`)).body.data.contest.status).toBe('ACTIVE');
    const fin = await A.post('/contests/finalize-due');
    expect(fin.body.data.finalized).toBeGreaterThanOrEqual(1);
    const after = await A.get(`/contests/${id}/standings`);
    expect(after.body.data.contest.status).toBe('FINISHED');
    const draft = await create('contest', { name: 'No dates' });
    expect((await A.post(`/contests/${draft}/start`)).status).toBe(400);
  });

  it('serves the team TV payload', async () => {
    const tv = await A.get('/gamification/tv');
    expect(tv.status).toBe(200);
    expect(Object.keys(tv.body.data)).toEqual(expect.arrayContaining(['leaderboard', 'contests', 'recentBadges', 'generatedAt']));
  });
});

describe('joined reports and advanced charts', () => {
  const def = {
    primary: { object: 'company' },
    joins: [{ alias: 'opps', object: 'opportunity', left: 'id', right: 'companyId', kind: 'LEFT' }],
    type: 'SUMMARY',
    groupings: { rows: [{ field: 'name' }], columns: [] },
    aggregates: [{ op: 'sum', field: 'opps.amount.amountMinor' }],
  };

  it('runs a cross-object report, saves it, runs it again and schedules it', async () => {
    const pre = await A.post('/joined-reports/preview', def);
    expect(pre.status).toBe(200);
    const acme = pre.body.data.result.groups.find((g: { labels: string[] }) => g.labels[0] === 'Acme');
    expect(acme.values[0]).toBe(1_000_000);
    const saved = await A.post('/joined-reports', { name: 'Revenue by account', definition: def });
    expect(saved.status).toBe(201);
    const run = await A.post(`/joined-reports/${saved.body.data.id}/run`);
    expect(run.body.data.totalRows).toBeGreaterThan(3);
    const sched = await A.post('/report-schedules', { targetType: 'JOINED_REPORT', targetId: saved.body.data.id, cron: '0 8 * * 1', tz: 'Africa/Lagos', recipients: ['boss@example.com'], format: 'CSV' });
    expect(sched.status).toBe(201);
    expect(sched.body.data.targetType).toBe('JOINED_REPORT');
    expect((await A.post('/report-schedules', { targetType: 'JOINED_REPORT', targetId: '00000000-0000-4000-8000-000000000009', cron: '0 8 * * 1', recipients: ['a@b.co'] })).status).toBe(404);
    expect((await A.delete(`/joined-reports/${saved.body.data.id}`)).status).toBe(204);
    expect((await A.get('/report-schedules')).body.data.find((s: { id: string }) => s.id === sched.body.data.id)).toBeUndefined();
  });

  it('rejects unknown objects, fields and malformed definitions', async () => {
    expect((await A.post('/joined-reports/preview', { ...def, primary: { object: 'payroll' } })).status).toBe(400);
    expect((await A.post('/joined-reports/preview', { ...def, groupings: { rows: [{ field: 'secretSalary' }], columns: [] } })).status).toBe(400);
    expect((await A.post('/joined-reports/preview', { ...def, joins: [{ alias: 'o', object: 'opportunity', left: 'nope', right: 'companyId' }] })).status).toBe(400);
    expect((await A.post('/joined-reports/preview', { primary: {} })).status).toBe(400);
  });

  it('never shows rows outside the viewer programme scope', async () => {
    const p2 = await addProgramme(app, t.tenantId, 'Scoped');
    const scoped = await addMember(app, t, { role: 'Member', programmeIds: [p2] });
    const S = api(app, scoped.token, t.slug);
    const pre = await S.post('/joined-reports/preview', { ...def, type: 'TABULAR', columns: ['name'], groupings: { rows: [], columns: [] }, aggregates: [] });
    expect(pre.status).toBe(200);
    expect(pre.body.data.totalRows).toBe(0);
    expect(pre.body.data.result.rows).toEqual([]);
  });

  it('serves gauge, heatmap, cohort and funnel charts and widgets', async () => {
    const g = await A.post('/charts/advanced', { kind: 'GAUGE', object: 'opportunity', aggregate: { op: 'sum', field: 'amount.amountMinor' }, target: 1_000_000_000 });
    expect(g.body.data).toMatchObject({ kind: 'GAUGE', band: 'bad' });
    const h = await A.post('/charts/advanced', { kind: 'HEATMAP', object: 'opportunity', x: { field: 'stage' }, y: { field: 'closeDate', granularity: 'month' } });
    expect(h.body.data.xLabels.length).toBeGreaterThan(0);
    const c = await A.post('/charts/advanced', { kind: 'COHORT', object: 'opportunity', eventField: 'closeDate' });
    expect(c.body.data.cohorts.length).toBeGreaterThan(0);
    const f = await A.post('/charts/advanced', { kind: 'FUNNEL', object: 'opportunity' });
    expect(f.body.data.steps.map((s: { key: string }) => s.key)).not.toContain('LOST');
    expect(f.body.data.steps[0].pctOfTop).toBe(100);
    expect((await A.post('/charts/advanced', { kind: 'GAUGE', object: 'opportunity' })).status).toBe(400);
    expect((await A.post('/charts/advanced', { kind: 'PIE', object: 'opportunity' })).status).toBe(400);

    const dash = await A.post('/dashboards', { title: 'Revenue' });
    const w = await A.post(`/dashboards/${dash.body.data.id}/widgets`, { type: 'GAUGE', title: 'Target', config: { object: 'opportunity', aggregate: { op: 'count' }, target: 10 } });
    expect(w.status).toBe(201);
    const data = await A.post(`/dashboard-widgets/${w.body.data.id}/data`, {});
    expect(data.body.data).toMatchObject({ kind: 'GAUGE', target: 10 });
    // Dashboard-wide filters still narrow the new chart types.
    const narrowed = await A.post(`/dashboard-widgets/${w.body.data.id}/data`, { filters: [{ id: 'f1', object: 'opportunity', field: 'stage', condition: { eq: 'WON' } }] });
    expect(narrowed.body.data.value).toBeLessThan(data.body.data.value);
  });
});

describe('warehouse sync', () => {
  const written: { schema: string; table: string; columns: string[]; rows: unknown[][] }[] = [];
  const fake: WarehouseDriver = {
    id: 'postgres',
    test: async () => undefined,
    replaceTable: async (schema, table, columns, rows) => { written.push({ schema, table, columns: columns.map((c) => c.name), rows }); return rows.length; },
    close: async () => undefined,
  };

  it('exports configured objects through the driver interface and never returns credentials', async () => {
    app.get(WarehouseService).useFactory((id, cfg) => { void createDriver(id, cfg).close(); return fake; }); // real config validation, fake destination
    const created = await A.post('/warehouse-syncs', { name: 'Reporting DB', driver: 'postgres', config: { connectionString: 'postgres://u:secret@h/db' }, targetSchema: 'Kasuwa Prod', objects: ['company', 'opportunity'] });
    expect(created.status).toBe(201);
    expect(JSON.stringify(created.body)).not.toContain('secret');
    expect(created.body.data.targetSchema).toBe('kasuwa_prod');
    const stored = await db.withTenantTx(sys(), async (tx) => (await tx.execute(sql`select config_encrypted from warehouse_sync where id = ${created.body.data.id}`)).rows[0] as { config_encrypted: string });
    expect(stored.config_encrypted.startsWith('v1.')).toBe(true);
    expect(stored.config_encrypted).not.toContain('secret');

    const run = await A.post(`/warehouse-syncs/${created.body.data.id}/run`);
    expect(run.body.data.status).toBe('SUCCESS');
    expect(run.body.data.rows.company).toBeGreaterThan(3);
    const company = written.find((w) => w.table === 'company')!;
    expect(company.schema).toBe('kasuwa_prod');
    expect(company.columns).toEqual(expect.arrayContaining(['id', 'name', 'address']));
    expect(company.rows[0]!.length).toBe(company.columns.length);
    expect((await A.get(`/warehouse-syncs/${created.body.data.id}/runs`)).body.data[0].status).toBe('SUCCESS');
    expect(JSON.stringify((await A.get('/warehouse-syncs')).body)).not.toContain('config');

    expect((await plain.get('/warehouse-syncs')).status).toBe(403);
    expect((await A.post('/warehouse-syncs', { name: 'x', driver: 'postgres', config: {}, objects: ['company'] })).status).toBe(400);
    expect((await A.post('/warehouse-syncs', { name: 'x', driver: 'postgres', config: { connectionString: 'postgres://u:p@h/db' }, objects: ['nonsense'] })).status).toBe(400);
  });

  it('reports a failing driver as a failed run instead of throwing, and the stubs refuse to connect', async () => {
    const boom: WarehouseDriver = { ...fake, replaceTable: async () => { throw new Error('disk full'); } };
    app.get(WarehouseService).useFactory(() => boom);
    const s = await A.post('/warehouse-syncs', { name: 'Flaky', driver: 'postgres', config: { connectionString: 'postgres://u:p@h/db' }, objects: ['company'] });
    const run = await A.post(`/warehouse-syncs/${s.body.data.id}/run`);
    expect(run.body.data.status).toBe('FAILED');
    expect(run.body.data.error).toContain('disk full');
    app.get(WarehouseService).useFactory(createDriver);
    const bq = await A.post('/warehouse-syncs', { name: 'BQ', driver: 'bigquery', config: { projectId: 'p', dataset: 'd', credentialsJson: '{}' }, objects: ['company'] });
    expect(bq.status).toBe(400);
    expect(JSON.stringify(bq.body)).toContain('not available');
    expect((await A.delete(`/warehouse-syncs/${s.body.data.id}`)).status).toBe(204);
  });
});
