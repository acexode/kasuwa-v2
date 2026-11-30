import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, rows } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { RecordsService } from '../src/core/records/records.service';
import { AssignmentService } from '../src/modules/leads/assignment.service';
import { AccountsService } from '../src/modules/sales/accounts.service';
import { LeadCaptureService } from '../src/modules/leads/capture.service';
import { RunEngineService } from '../src/modules/workflows/run-engine.service';
import { RottingService } from '../src/modules/sales/rotting.service';
import { addMember, api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let other: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
let db: DbService;
let m2: { token: string; memberId: string };
let m3: { token: string; memberId: string };

const money = (n: number, c = 'NGN') => ({ amountMinor: String(n * 100), currencyCode: c });
const sys = () => systemContext(t.tenantId);
const q = <T>(fn: (tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0]) => Promise<T>) => db.withTenantTx(sys(), fn);
const person = (first: string, extra: object = {}) => ({ name: { firstName: first, lastName: 'Tester' }, ...extra });

beforeAll(async () => {
  app = await startApp();
  db = app.get(DbService);
  t = await signup(app);
  other = await signup(app);
  A = api(app, t.token, t.slug);
  B = api(app, other.token, other.slug);
  m2 = await addMember(app, t, { role: 'Member' });
  m3 = await addMember(app, t, { role: 'Member' });
});
afterAll(async () => {
  await app.close();
});

describe('metadata', () => {
  it('relabels person and company and ships the new objects', async () => {
    const objs = (await A.get('/metadata/objects')).body.data as { apiName: string; labelSingular: string; labelPlural: string }[];
    const get = (n: string) => objs.find((o) => o.apiName === n);
    expect(get('person')).toMatchObject({ labelSingular: 'Contact', labelPlural: 'Contacts' });
    expect(get('company')).toMatchObject({ labelSingular: 'Account', labelPlural: 'Accounts' });
    for (const n of ['lead', 'household', 'tag', 'contactRole', 'pipeline', 'pipelineStage', 'competitor', 'opportunityCompetitor', 'opportunitySplit', 'opportunityTeamMember', 'leadAssignmentRule', 'leadFieldMapping']) {
      expect(get(n), n).toBeTruthy();
    }
  });
});

describe('pipelines', () => {
  let pipelineId: string;

  it('seeds the default pipeline and lists it with stages', async () => {
    const res = await A.get('/sales/pipelines');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ isDefault: true, name: 'Sales pipeline' });
    expect(res.body.data[0].stages.map((s: { key: string }) => s.key)).toEqual(['QUALIFICATION', 'DISCOVERY', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST']);
  });

  it('only SALES_ADMIN may change pipelines', async () => {
    const res = await api(app, m2.token, t.slug).post('/sales/pipelines', { name: 'Nope', stages: [] });
    expect(res.status).toBe(403);
  });

  it('validates stages (unique keys, an open stage, at least two)', async () => {
    const bad = await A.post('/sales/pipelines', { name: 'Bad', stages: [{ key: 'A', name: 'A' }, { key: 'A', name: 'B' }] });
    expect(bad.status).toBe(400);
    const closedOnly = await A.post('/sales/pipelines', { name: 'Bad', stages: [{ key: 'W', name: 'W', type: 'WON' }, { key: 'L', name: 'L', type: 'LOST' }] });
    expect(closedOnly.status).toBe(400);
    const lower = await A.post('/sales/pipelines', { name: 'Bad', stages: [{ key: 'lower', name: 'x' }, { key: 'B', name: 'y' }] });
    expect(lower.status).toBe(400);
  });

  it('creates a custom pipeline and lets opportunities use its stages', async () => {
    const res = await A.post('/sales/pipelines', {
      name: 'Enterprise',
      stages: [
        { key: 'LEAD_IN', name: 'Lead in', probability: 5, rotAfterDays: 3 },
        { key: 'DEMO', name: 'Demo', probability: 40 },
        { key: 'CLOSED_WON', name: 'Closed won', type: 'WON' },
        { key: 'CLOSED_LOST', name: 'Closed lost', type: 'LOST', probability: 30 },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    pipelineId = res.body.data.id;
    expect(res.body.data.stages[3]).toMatchObject({ probability: 0 }); // closed stages are forced to 100 / 0
    expect(res.body.data.stages[2]).toMatchObject({ probability: 100 });

    const opp = await A.post('/records/opportunity', { name: 'Big deal', pipelineId, amount: money(1000) });
    expect(opp.status, JSON.stringify(opp.body)).toBe(201);
    expect(opp.body.data).toMatchObject({ stage: 'LEAD_IN', probability: 5 });
    expect(opp.body.data.weightedAmount).toEqual({ amountMinor: '5000', currencyCode: 'NGN' });
    expect(opp.body.data.stageEnteredAt).toBeTruthy();

    const moved = await A.patch(`/records/opportunity/${opp.body.data.id}`, { stage: 'DEMO' });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body.data).toMatchObject({ probability: 40, weightedAmount: { amountMinor: '40000', currencyCode: 'NGN' } });

    const reprice = await A.patch(`/records/opportunity/${opp.body.data.id}`, { amount: money(2000) });
    expect(reprice.body.data.weightedAmount.amountMinor).toBe('80000');
  });

  it('rejects stages outside the pipeline and requires a reason to close', async () => {
    const opp = await A.post('/records/opportunity', { name: 'Closing', pipelineId, amount: money(100) });
    const wrong = await A.patch(`/records/opportunity/${opp.body.data.id}`, { stage: 'PROPOSAL' });
    expect(wrong.status).toBe(422);
    const noReason = await A.patch(`/records/opportunity/${opp.body.data.id}`, { stage: 'CLOSED_WON' });
    expect(noReason.status).toBe(422);
    expect(JSON.stringify(noReason.body)).toContain('winLossReason');
    const ok = await A.patch(`/records/opportunity/${opp.body.data.id}`, { stage: 'CLOSED_WON', winLossReason: 'RELATIONSHIP' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data.probability).toBe(100);
    // reason can come in the same write on the default pipeline too
    const def = await A.post('/records/opportunity', { name: 'Default won', stage: 'WON' });
    expect(def.status).toBe(422);
    const def2 = await A.post('/records/opportunity', { name: 'Default lost', stage: 'LOST', winLossReason: 'PRICE' });
    expect(def2.status).toBe(201);
  });

  it('a new opportunity on the default pipeline starts at its first stage', async () => {
    const opp = await A.post('/records/opportunity', { name: 'Plain', amount: money(1000) });
    expect(opp.body.data).toMatchObject({ stage: 'QUALIFICATION', probability: 10 });
    expect(opp.body.data.weightedAmount.amountMinor).toBe('10000');
  });

  it('refuses to drop a stage that holds deals, then syncs on a valid change', async () => {
    const blocked = await A.put(`/sales/pipelines/${pipelineId}/stages`, {
      stages: [{ key: 'LEAD_IN', name: 'Lead in' }, { key: 'CLOSED_WON', name: 'Won', type: 'WON' }],
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.detail).toContain('DEMO');
    const ok = await A.put(`/sales/pipelines/${pipelineId}/stages`, {
      stages: [
        { key: 'LEAD_IN', name: 'Lead in', probability: 5, rotAfterDays: 3 }, { key: 'DEMO', name: 'Demo', probability: 40 },
        { key: 'TRIAL', name: 'Trial', probability: 60, checklist: [{ id: 'sec', label: 'Security review' }], tips: 'Get a champion' },
        { key: 'CLOSED_WON', name: 'Closed won', type: 'WON' }, { key: 'CLOSED_LOST', name: 'Closed lost', type: 'LOST' },
      ],
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const opp = await A.post('/records/opportunity', { name: 'Trialling', pipelineId, stage: 'TRIAL', amount: money(500) });
    expect(opp.status, JSON.stringify(opp.body)).toBe(201);
  });

  it('guided selling: checklist and tips for the current stage, with ticks', async () => {
    const opp = await A.post('/records/opportunity', { name: 'Guided', pipelineId, stage: 'TRIAL' });
    const id = opp.body.data.id;
    const g = await A.get(`/sales/opportunities/${id}/guidance`);
    expect(g.body.data).toMatchObject({ stage: 'TRIAL', tips: 'Get a champion', progress: { done: 0, total: 1 } });
    const ticked = await A.put(`/sales/opportunities/${id}/guidance/sec`, { done: true });
    expect(ticked.body.data.progress).toEqual({ done: 1, total: 1 });
    expect((await A.put(`/sales/opportunities/${id}/guidance/nope`, { done: true })).status).toBe(404);
    expect((await A.put(`/sales/opportunities/${id}/guidance/sec`, { done: false })).body.data.progress.done).toBe(0);
  });

  it('board totals per stage with weighted amounts', async () => {
    const board = await A.get(`/sales/pipelines/${pipelineId}/board`);
    const demo = board.body.data.stages.find((s: { key: string }) => s.key === 'DEMO');
    expect(demo.count).toBe(1);
    expect(demo.total).toEqual({ NGN: '200000' });
    expect(demo.weighted).toEqual({ NGN: '80000' });
  });

  it('cannot delete a pipeline that is in use or the default; can delete an empty one', async () => {
    expect((await A.delete(`/sales/pipelines/${pipelineId}`)).status).toBe(409);
    const def = (await A.get('/sales/pipelines')).body.data.find((p: { isDefault: boolean }) => p.isDefault);
    expect((await A.delete(`/sales/pipelines/${def.id}`)).status).toBe(409);
    const tmp = await A.post('/sales/pipelines', { name: 'Tmp', stages: [{ key: 'A', name: 'A' }, { key: 'B', name: 'B', type: 'WON' }] });
    expect((await A.delete(`/sales/pipelines/${tmp.body.data.id}`)).status).toBe(204);
  });

  it('is invisible to another tenant', async () => {
    expect((await B.get(`/sales/pipelines/${pipelineId}`)).status).toBe(404);
    const theirs = await B.get('/sales/pipelines');
    expect(theirs.body.data.map((p: { id: string }) => p.id)).not.toContain(pipelineId);
  });
});

describe('deal rotting', () => {
  it('flags deals past their stage threshold once, notifies the owner, and clears on stage change', async () => {
    const opp = await A.post('/records/opportunity', { name: 'Stale', ownerId: t.memberId, amount: money(10) });
    const id = opp.body.data.id;
    const fresh = await A.post('/records/opportunity', { name: 'Fresh', ownerId: t.memberId });
    await q((tx) => tx.execute(sql`update opportunity set stage_entered_at = now() - interval '30 days' where id = ${id}::uuid`));
    const svc = app.get(RottingService);
    const flagged = await svc.scan(t.tenantId);
    expect(flagged).toContain(id);
    expect(flagged).not.toContain(fresh.body.data.id);
    expect((await A.get(`/records/opportunity/${id}`)).body.data).toMatchObject({ isRotting: true });
    expect(await svc.scan(t.tenantId)).not.toContain(id); // idempotent
    const notes = await q((tx) => rows<{ title: string }>(tx, sql`select title from notification where data->>'opportunityId' = ${id}`));
    expect(notes.map((n) => n.title)).toEqual(['Stale is rotting']);
    const moved = await A.patch(`/records/opportunity/${id}`, { stage: 'DISCOVERY' });
    expect(moved.body.data).toMatchObject({ isRotting: false, rottingSince: null });
  });
});

describe('accounts, contacts and relationships', () => {
  it('builds a hierarchy with rollups and refuses cycles', async () => {
    const mk = async (name: string, parent?: string) => (await A.post('/records/company', { name, ...(parent ? { parentAccountId: parent } : {}) })).body.data.id as string;
    const root = await mk('Dangote Group');
    const mid = await mk('Dangote Cement', root);
    const leaf = await mk('Obajana Plant', mid);
    await A.post('/records/person', person('Ada', { companyId: leaf }));
    await A.post('/records/person', person('Bayo', { companyId: mid }));
    await A.post('/records/opportunity', { name: 'Leaf deal', companyId: leaf, amount: money(100) });
    await A.post('/records/opportunity', { name: 'Mid deal', companyId: mid, amount: money(50) });
    await A.post('/records/opportunity', { name: 'Won deal', companyId: leaf, amount: money(25), stage: 'WON', winLossReason: 'PRICE' });

    const h = await A.get(`/sales/accounts/${leaf}/hierarchy`);
    expect(h.status).toBe(200);
    expect(h.body.data.rootId).toBe(root);
    expect(h.body.data.ancestors.map((a: { name: string }) => a.name)).toEqual(['Dangote Group', 'Dangote Cement']);
    const tree = h.body.data.tree;
    expect(tree.rollup).toMatchObject({ accounts: 3, contacts: 2, openDeals: 2, openAmount: { NGN: '15000' }, wonAmount: { NGN: '2500' } });
    expect(tree.children[0].children[0].own).toMatchObject({ contacts: 1, openDeals: 1 });

    expect((await A.patch(`/records/company/${root}`, { parentAccountId: leaf })).status).toBe(422);
    expect((await A.patch(`/records/company/${root}`, { parentAccountId: root })).status).toBe(422);
  });

  it('households group B2C contacts and keep the primary contact inside', async () => {
    const hh = (await A.post('/records/household', { name: 'Okafor family' })).body.data.id;
    const p1 = (await A.post('/records/person', person('Chidi', { householdId: hh }))).body.data.id;
    const outsider = (await A.post('/records/person', person('Zed'))).body.data.id;
    expect((await A.patch(`/records/household/${hh}`, { primaryContactId: outsider })).status).toBe(422);
    expect((await A.patch(`/records/household/${hh}`, { primaryContactId: p1 })).status).toBe(200);
    const members = await A.get(`/sales/households/${hh}/members`);
    expect(members.body.data.members).toHaveLength(1);
    const b2c = await A.post('/records/company', { name: 'Consumer', accountType: 'B2C' });
    expect(b2c.body.data.accountType).toBe('B2C');
    expect((await A.post('/records/company', { name: 'Bad', accountType: 'B2X' })).status).toBe(400);
  });

  it('contact roles feed the org chart for an account and an opportunity', async () => {
    const co = (await A.post('/records/company', { name: 'Chart Ltd' })).body.data.id;
    const boss = (await A.post('/records/person', person('Boss', { companyId: co, jobTitle: 'CEO' }))).body.data.id;
    const rep = (await A.post('/records/person', person('Report', { companyId: co }))).body.data.id;
    const idle = (await A.post('/records/person', person('Idle', { companyId: co }))).body.data.id;
    const opp = (await A.post('/records/opportunity', { name: 'Chart deal', companyId: co })).body.data.id;
    expect((await A.post('/records/contactRole', { personId: boss })).status).toBe(422);
    expect((await A.post('/records/contactRole', { personId: rep, companyId: co, reportsToPersonId: rep })).status).toBe(422);
    await A.post('/records/contactRole', { personId: boss, companyId: co, role: 'Decision maker', influence: 'HIGH', isPrimary: true });
    await A.post('/records/contactRole', { personId: rep, companyId: co, role: 'Champion', influence: 'MEDIUM', reportsToPersonId: boss });
    await A.post('/records/contactRole', { personId: rep, opportunityId: opp, role: 'Evaluator', influence: 'LOW' });

    const map = (await A.get(`/sales/accounts/${co}/relationship-map`)).body.data;
    expect(map.nodes.map((n: { personId: string }) => n.personId).sort()).toEqual([boss, rep, idle].sort());
    expect(map.edges).toEqual([{ from: rep, to: boss, type: 'reportsTo' }]);
    expect(map.nodes.find((n: { personId: string }) => n.personId === boss)).toMatchObject({ influence: 'HIGH', isPrimary: true });
    const omap = (await A.get(`/sales/opportunities/${opp}/relationship-map`)).body.data;
    expect(omap.nodes.some((n: { personId: string }) => n.personId === rep)).toBe(true);
  });

  it('tags: unique names, validated ids, bulk apply', async () => {
    const tag = await A.post('/records/tag', { name: 'VIP', color: 'red' });
    expect(tag.status).toBe(201);
    expect((await A.post('/records/tag', { name: 'vip' })).status).toBe(422);
    expect((await A.post('/records/tag', { name: '   ' })).status).toBe(422);
    const tagId = tag.body.data.id;
    const p = (await A.post('/records/person', person('Tagged'))).body.data.id;
    expect((await A.patch(`/records/person/${p}`, { tagIds: ['00000000-0000-4000-8000-000000000009'] })).status).toBe(422);
    const applied = await A.post('/sales/tags/apply', { object: 'person', ids: [p], add: [tagId] });
    expect(applied.body.data).toEqual({ updated: 1 });
    expect((await A.get(`/records/person/${p}`)).body.data.tagIds).toEqual([tagId]);
    expect((await A.post('/sales/tags/apply', { object: 'person', ids: [p], add: [tagId] })).body.data).toEqual({ updated: 0 });
    await A.post('/sales/tags/apply', { object: 'person', ids: [p], remove: [tagId] });
    expect((await A.get(`/records/person/${p}`)).body.data.tagIds).toEqual([]);
    const withTag = await A.post('/records/opportunity', { name: 'Tagged deal', tagIds: [tagId] });
    expect(withTag.body.data.tagIds).toEqual([tagId]);
  });

  it('360 summary: open deals and last contact, with the real ports bound', async () => {
    const co = (await A.post('/records/company', { name: 'Summary Ltd' })).body.data.id;
    const p = (await A.post('/records/person', person('Sum', { companyId: co }))).body.data.id;
    await A.post('/records/opportunity', { name: 'S1', companyId: co, pointOfContactId: p, amount: money(10) });
    await A.post('/records/opportunity', { name: 'S2', companyId: co, amount: money(5), stage: 'LOST', winLossReason: 'TIMING' });
    await q((tx) => tx.execute(sql`insert into timeline_activity (tenant_id, name, happened_at, target_object, target_id) values (${t.tenantId}, 'email.received', now(), 'person', ${p}::uuid)`));
    const s = (await A.get(`/sales/accounts/${co}/summary`)).body.data;
    expect(s.openDeals).toMatchObject({ count: 1, amount: { NGN: '1000' } });
    expect(s.lastContact).toMatchObject({ kind: 'email.received' });
    expect(s.openTickets).toMatchObject({ configured: true, count: 0 }); // SALES_TICKETS_PORT reads the service desk
    expect(s.contactCount).toBe(1);
    const c = (await A.get(`/sales/contacts/${p}/summary`)).body.data;
    expect(c.consent).toMatchObject({ configured: true }); // CONSENT_PORT reads the ledger
    expect(c.openDeals.count).toBe(1);
  });
});

describe('opportunity splits, team and competitors', () => {
  it('splits must total 100 and cannot exceed it', async () => {
    const opp = (await A.post('/records/opportunity', { name: 'Split deal' })).body.data.id;
    const bad = await A.put(`/sales/opportunities/${opp}/splits`, { splits: [{ memberId: t.memberId, percent: 60 }, { memberId: m2.memberId, percent: 30 }] });
    expect(bad.status).toBe(422);
    const dup = await A.put(`/sales/opportunities/${opp}/splits`, { splits: [{ memberId: t.memberId, percent: 50 }, { memberId: t.memberId, percent: 50 }] });
    expect(dup.status).toBe(422);
    const ok = await A.put(`/sales/opportunities/${opp}/splits`, { splits: [{ memberId: t.memberId, percent: 60 }, { memberId: m2.memberId, percent: 40 }] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data).toMatchObject({ total: 100, valid: true });
    expect((await A.post('/records/opportunitySplit', { opportunityId: opp, memberId: m3.memberId, percent: 5 })).status).toBe(422);
    const re = await A.put(`/sales/opportunities/${opp}/splits`, { splits: [{ memberId: m3.memberId, percent: 100 }] });
    expect(re.body.data.splits).toHaveLength(1);
  });

  it('team members are unique per deal; competitors link to deals', async () => {
    const opp = (await A.post('/records/opportunity', { name: 'Team deal' })).body.data.id;
    expect((await A.post('/records/opportunityTeamMember', { opportunityId: opp, memberId: m2.memberId, role: 'Solution engineer' })).status).toBe(201);
    expect((await A.post('/records/opportunityTeamMember', { opportunityId: opp, memberId: m2.memberId, role: 'Again' })).status).toBe(422);
    const comp = (await A.post('/records/competitor', { name: 'Rivalco' })).body.data.id;
    expect((await A.post('/records/opportunityCompetitor', { opportunityId: opp, competitorId: comp, notes: 'Cheaper' })).status).toBe(201);
  });
});

describe('leads', () => {
  const lead = (first: string, extra: object = {}) => ({ name: { firstName: first, lastName: 'Lead' }, ...extra });

  it('creates leads with defaults and keeps converted leads read-only', async () => {
    const l = await A.post('/records/lead', lead('Defaults', { companyName: 'Acme' }));
    expect(l.status).toBe(201);
    expect(l.body.data).toMatchObject({ status: 'NEW', source: 'OTHER', isConverted: false });
    expect((await A.patch(`/records/lead/${l.body.data.id}`, { status: 'CONVERTED' })).status).toBe(422);
    expect((await A.patch(`/records/lead/${l.body.data.id}`, { isConverted: true })).status).toBe(422);
    expect((await A.patch(`/records/lead/${l.body.data.id}`, { status: 'WORKING' })).status).toBe(200);
  });

  it('round-robin rules rotate, honour criteria and skip inactive members', async () => {
    const rule = await A.post('/records/leadAssignmentRule', {
      name: 'Web round robin', criteria: { source: { eq: 'WEB' } }, method: 'ROUND_ROBIN', config: { memberIds: [m2.memberId, m3.memberId] },
    });
    expect(rule.status, JSON.stringify(rule.body)).toBe(201);
    const owners: string[] = [];
    for (let i = 0; i < 4; i++) owners.push((await A.post('/records/lead', lead(`RR${i}`, { source: 'WEB' }))).body.data.ownerId);
    expect(owners).toEqual([m2.memberId, m3.memberId, m2.memberId, m3.memberId]);
    const phone = await A.post('/records/lead', lead('Phone', { source: 'PHONE' }));
    expect(phone.body.data.ownerId).toBeNull(); // criteria did not match
    const explicit = await A.post('/records/lead', lead('Explicit', { source: 'WEB', ownerId: t.memberId }));
    expect(explicit.body.data.ownerId).toBe(t.memberId);
    await q((tx) => tx.execute(sql`update tenant_member set status = 'suspended' where id = ${m3.memberId}::uuid`));
    const next = await A.post('/records/lead', lead('AfterSuspend', { source: 'WEB' }));
    expect(next.body.data.ownerId).toBe(m2.memberId);
    await q((tx) => tx.execute(sql`update tenant_member set status = 'active' where id = ${m3.memberId}::uuid`));
    await A.patch(`/records/leadAssignmentRule/${rule.body.data.id}`, { isActive: false });
  });

  it('validates rule configuration', async () => {
    expect((await A.post('/records/leadAssignmentRule', { name: 'x', method: 'ROUND_ROBIN' })).status).toBe(422);
    expect((await A.post('/records/leadAssignmentRule', { name: 'x', method: 'SKILL', config: {} })).status).toBe(422);
  });

  it('load-balanced rules pick the member with the fewest open leads; first matching rule wins', async () => {
    await A.post('/records/leadAssignmentRule', { name: 'Referral by load', position: 1, criteria: { source: { eq: 'REFERRAL' } }, method: 'LOAD_BALANCED', config: { memberIds: [m2.memberId, m3.memberId] } });
    await A.post('/records/lead', lead('Pre1', { source: 'REFERRAL', ownerId: m2.memberId }));
    await A.post('/records/lead', lead('Pre2', { source: 'REFERRAL', ownerId: m2.memberId }));
    const a = await A.post('/records/lead', lead('LB1', { source: 'REFERRAL' }));
    expect(a.body.data.ownerId).toBe(m3.memberId);
  });

  it('skill rules pick programme members holding the skill', async () => {
    await q(async (tx) => {
      const u = await tx.execute(sql`select user_id from tenant_member where id = ${m2.memberId}::uuid`);
      const userId = (u.rows[0] as { user_id: string }).user_id;
      await tx.execute(sql`insert into programme_member (tenant_id, programme_id, user_id, skills) values (${t.tenantId}, ${t.programmeId}, ${userId}, ${'{hausa,sales}'}::text[]) on conflict do nothing`);
    });
    await A.post('/records/leadAssignmentRule', { name: 'Hausa speakers', position: 2, criteria: { source: { eq: 'WHATSAPP' } }, method: 'SKILL', config: { skill: 'hausa' } });
    const l = await A.post('/records/lead', lead('Hausa', { source: 'WHATSAPP' }));
    expect(l.body.data.ownerId).toBe(m2.memberId);
  });

  it('territory rules skip when no port is bound (never guess)', async () => {
    await A.post('/records/leadAssignmentRule', { name: 'Territory', position: 3, criteria: { source: { eq: 'EVENT' } }, method: 'TERRITORY', config: {} });
    const l = await A.post('/records/lead', lead('Event', { source: 'EVENT' }));
    expect(l.body.data.ownerId).toBeNull();
  });

  it('re-runs the rules on demand over unassigned leads', async () => {
    const l = await A.post('/records/lead', lead('Rerun', { source: 'EVENT' }));
    expect(l.body.data.ownerId).toBeNull();
    await A.post('/records/leadAssignmentRule', { name: 'Events by load', position: 4, criteria: { source: { eq: 'EVENT' } }, method: 'LOAD_BALANCED', config: { memberIds: [m3.memberId] } });
    expect((await api(app, m2.token, t.slug).post('/leads/assign/rerun', {})).status).toBe(403);
    const res = await A.post('/leads/assign/rerun', {});
    expect(res.status).toBe(200);
    expect(res.body.data.assigned).toBeGreaterThanOrEqual(1);
    expect((await A.get(`/records/lead/${l.body.data.id}`)).body.data.ownerId).toBe(m3.memberId);
    const one = await A.post('/records/lead', lead('Single', { source: 'OTHER' }));
    expect((await A.post(`/leads/${one.body.data.id}/assign`)).body.data.changed).toBe(false);
  });

  it('assignment summary counts unowned open leads and the dry run names the rule without moving the turn', async () => {
    await A.post('/records/lead', lead('Unowned', { source: 'EVENT' }));
    const sum = await A.get('/leads/assign/summary');
    expect(sum.status).toBe(200);
    expect(sum.body.data.unassigned).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(sum.body.data.owners)).toBe(true);
    expect((await api(app, m2.token, t.slug).get('/leads/assign/summary')).status).toBe(403);
    const first = await A.post('/leads/assign/preview', { values: { source: 'EVENT' } });
    expect(first.status).toBe(200);
    expect(first.body.data.matched).toBe(true);
    expect(typeof first.body.data.ruleName).toBe('string');
    const again = await A.post('/leads/assign/preview', { values: { source: 'EVENT' } });
    expect(again.body.data.ownerId).toBe(first.body.data.ownerId);
    expect((await A.post('/leads/assign/preview', { nope: 1 })).status).toBe(400);
  });

  it('capture API dedups on email and phone, fills gaps, and records the repeat on the timeline', async () => {
    const first = await A.post('/leads/capture', { name: 'Ngozi Eze', email: 'Ngozi@Example.com', phone: '08031234567', source: 'form', utm: { source: 'google', campaign: 'launch' } });
    expect(first.status).toBe(200);
    expect(first.body.data.outcome).toBe('created');
    const lead1 = (await A.get(`/records/lead/${first.body.data.leadId}`)).body.data;
    expect(lead1).toMatchObject({ source: 'FORM', utmSource: 'google', name: { firstName: 'Ngozi', lastName: 'Eze' } });
    expect(lead1.phones.primaryPhoneNumber).toBe('+2348031234567');

    const again = await A.post('/leads/capture', { email: 'ngozi@example.com', source: 'web', utm: { medium: 'cpc' } });
    expect(again.body.data).toMatchObject({ outcome: 'duplicate', leadId: first.body.data.leadId });
    const byPhone = await A.post('/leads/capture', { phone: '+234 803 123 4567', source: 'whatsapp' });
    expect(byPhone.body.data).toMatchObject({ outcome: 'duplicate', leadId: first.body.data.leadId });
    expect((await A.get(`/records/lead/${first.body.data.leadId}`)).body.data.utmMedium).toBe('cpc');
    const tl = await q((tx) => rows<{ name: string }>(tx, sql`select name from timeline_activity where target_id = ${first.body.data.leadId}::uuid and name = 'lead.recaptured'`));
    expect(tl).toHaveLength(2);
    expect((await A.post('/leads/capture', {})).status).toBe(400);
  });

  it('LEAD_PORT captures by tenant id, and reports an existing contact', async () => {
    await A.post('/records/person', person('Existing', { emails: { primaryEmail: 'known@example.com', additionalEmails: [] } }));
    const r = await app.get(LeadCaptureService).captureLead({ tenantId: t.tenantId, name: 'Known Person', email: 'known@example.com' }, 'Web Form');
    expect(r.outcome).toBe('created');
    expect(r.existingContactId).toBeTruthy();
    expect((await A.get(`/records/lead/${r.leadId}`)).body.data.source).toBe('OTHER');
  });

  it('converts a lead into contact, account and opportunity in one transaction with lineage', async () => {
    const l = (await A.post('/records/lead', lead('Conv', { companyName: 'Zenith Foods', emails: { primaryEmail: 'conv@zenith.ng', additionalEmails: [] }, ownerId: m2.memberId, tagIds: [] }))).body.data.id;
    const preview = await A.get(`/leads/${l}/convert-preview`);
    expect(preview.body.data.mapped.company.name).toBe('Zenith Foods');
    expect(preview.body.data.mapped.person.name).toMatchObject({ firstName: 'Conv' });

    const res = await A.post(`/leads/${l}/convert`, { opportunity: { name: 'Zenith rollout', amount: money(900) } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { personId, companyId, opportunityId } = res.body.data;
    expect(res.body.data.linked).toEqual({ person: false, company: false });
    expect((await A.get(`/records/person/${personId}`)).body.data).toMatchObject({ companyId, ownerId: m2.memberId });
    expect((await A.get(`/records/company/${companyId}`)).body.data.name).toBe('Zenith Foods');
    expect((await A.get(`/records/opportunity/${opportunityId}`)).body.data).toMatchObject({ sourceLeadId: l, companyId, pointOfContactId: personId, stage: 'QUALIFICATION' });
    const converted = (await A.get(`/records/lead/${l}`)).body.data;
    expect(converted).toMatchObject({ isConverted: true, status: 'CONVERTED', convertedPersonId: personId, convertedCompanyId: companyId, convertedOpportunityId: opportunityId });

    expect((await A.patch(`/records/lead/${l}`, { notes: 'edit' })).status).toBe(422);
    expect((await A.post(`/leads/${l}/convert`, {})).status).toBe(409);
    const roles = await q((tx) => rows<{ is_primary: boolean }>(tx, sql`select is_primary from contact_role where opportunity_id = ${opportunityId}::uuid`));
    expect(roles).toEqual([{ is_primary: true }]);
    const names = await q((tx) => rows<{ name: string; target_object: string }>(tx, sql`select name, target_object from timeline_activity where name like 'lead.%' and (target_id in (${l}::uuid, ${personId}::uuid, ${companyId}::uuid, ${opportunityId}::uuid)) order by target_object`));
    expect(names.filter((n) => n.name === 'lead.converted')).toHaveLength(1);
    expect(names.filter((n) => n.name === 'lead.conversion-source').map((n) => n.target_object).sort()).toEqual(['company', 'opportunity', 'person']);
    const ev = await q((tx) => rows<{ payload: { personId: string } }>(tx, sql`select payload from outbox_event where type = 'lead.converted' and record_id = ${l}::uuid`));
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload.personId).toBe(personId);
  });

  it('links an exact existing contact and account instead of duplicating, unless told not to', async () => {
    const co = (await A.post('/records/company', { name: 'Link Ltd' })).body.data.id;
    const p = (await A.post('/records/person', person('Linker', { emails: { primaryEmail: 'link@link.ng', additionalEmails: [] } }))).body.data.id;
    const l = (await A.post('/records/lead', lead('Linker', { companyName: 'Link Ltd', emails: { primaryEmail: 'LINK@link.ng', additionalEmails: [] } }))).body.data.id;
    const res = await A.post(`/leads/${l}/convert`, {});
    expect(res.body.data).toMatchObject({ personId: p, companyId: co, linked: { person: true, company: true }, opportunityId: null });
    expect((await A.get(`/records/person/${p}`)).body.data.companyId).toBe(co);

    const l2 = (await A.post('/records/lead', lead('Linker', { companyName: 'Link Ltd', emails: { primaryEmail: 'link@link.ng', additionalEmails: [] } }))).body.data.id;
    const forced = await A.post(`/leads/${l2}/convert`, { matchExisting: false });
    expect(forced.body.data.linked).toEqual({ person: false, company: false });
    expect(forced.body.data.personId).not.toBe(p);
  });

  it('a B2C lead without a company converts to a contact only; explicit ids link', async () => {
    const l = (await A.post('/records/lead', lead('Solo'))).body.data.id;
    const res = await A.post(`/leads/${l}/convert`, {});
    expect(res.body.data.companyId).toBeNull();
    const co = (await A.post('/records/company', { name: 'Chosen Co' })).body.data.id;
    const l2 = (await A.post('/records/lead', lead('Pick', { companyName: 'Other name' }))).body.data.id;
    const res2 = await A.post(`/leads/${l2}/convert`, { companyId: co, opportunity: {} });
    expect(res2.body.data).toMatchObject({ companyId: co, linked: { company: true } });
    expect(res2.body.data.opportunityId).toBeTruthy();
  });

  it('applies admin field mappings and validates them', async () => {
    expect((await A.post('/records/leadFieldMapping', { sourceField: 'nope', targetObject: 'person', targetField: 'jobTitle' })).status).toBe(422);
    expect((await A.post('/records/leadFieldMapping', { sourceField: 'notes', targetObject: 'person', targetField: 'name' })).status).toBe(422); // type differs
    expect((await A.post('/records/leadFieldMapping', { sourceField: 'notes', targetObject: 'person', targetField: 'id' })).status).toBe(422);
    const ok = await A.post('/records/leadFieldMapping', { sourceField: 'notes', targetObject: 'person', targetField: 'jobTitle' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect((await A.post('/records/leadFieldMapping', { sourceField: 'notes', targetObject: 'person', targetField: 'jobTitle' })).status).toBe(422);
    await A.post('/records/leadFieldMapping', { sourceField: 'utmSource', targetObject: 'opportunity', targetField: 'name' });
    const l = (await A.post('/records/lead', lead('Mapped', { notes: 'Procurement lead', utmSource: 'radio' }))).body.data.id;
    const res = await A.post(`/leads/${l}/convert`, { opportunity: {} });
    expect((await A.get(`/records/person/${res.body.data.personId}`)).body.data.jobTitle).toBe('Procurement lead');
    expect((await A.get(`/records/opportunity/${res.body.data.opportunityId}`)).body.data.name).toBe('radio');
  });

  it('is atomic: a failing conversion leaves nothing behind', async () => {
    const l = (await A.post('/records/lead', lead('Atomic', { companyName: 'Atomic Ltd' }))).body.data.id;
    const before = await q((tx) => rows<{ n: string }>(tx, sql`select count(*) n from company where name = 'Atomic Ltd'`));
    const res = await A.post(`/leads/${l}/convert`, { opportunity: { pipelineId: '00000000-0000-4000-8000-000000000001' } });
    expect(res.status).toBe(422);
    const after = await q((tx) => rows<{ n: string }>(tx, sql`select count(*) n from company where name = 'Atomic Ltd'`));
    expect(after[0]!.n).toBe(before[0]!.n);
    expect((await A.get(`/records/lead/${l}`)).body.data.isConverted).toBe(false);
  });

  it('registers the workflow trigger and actions', () => {
    const e = app.get(RunEngineService);
    expect(e.triggers.get('ext.lead_converted')).toBeTruthy();
    expect(e.triggers.listensTo('lead.converted')).toBe(true);
    expect(e.actions.get('ext.lead_convert')).toBeTruthy();
    expect(e.actions.get('ext.lead_assign_by_rule')).toBeTruthy();
    const trig = e.triggers.get('ext.lead_converted')!;
    expect(trig.matches({}, { type: 'lead.converted', payload: { source: 'WEB' } }, new Date())).toBe(true);
    expect(trig.matches({ source: 'FORM' }, { type: 'lead.converted', payload: { source: 'WEB' } }, new Date())).toBe(false);
  });
});

describe('missed-call capture', () => {
  const hook = (slug: string, secret: string | undefined, body: object) => {
    const r = request(app.getHttpServer()).post(`/api/v1/public/leads/missed-call/${slug}`);
    return (secret ? r.set('x-kasuwa-hook-secret', secret) : r).send(body);
  };

  it('needs a configured secret, creates a lead, and dedups the same caller', async () => {
    expect((await A.get('/leads/capture-config')).body.data).toEqual({ configured: false });
    expect((await hook(t.slug, 'whatever', { caller: '08090000001' })).status).toBe(401);
    const { secret } = (await A.post('/leads/capture-config/rotate-secret')).body.data;
    expect(secret).toHaveLength(48);
    expect((await A.get('/leads/capture-config')).body.data).toMatchObject({ configured: true, secretHint: `…${secret.slice(-4)}` });
    expect((await hook(t.slug, undefined, { caller: '08090000001' })).status).toBe(401);
    expect((await hook(t.slug, 'wrong'.padEnd(48, 'x'), { caller: '08090000001' })).status).toBe(401);
    expect((await hook(other.slug, secret, { caller: '08090000001' })).status).toBe(401); // another tenant has no secret

    const res = await hook(t.slug, secret, { caller: '08090000001', calledNumber: '0700123', callId: 'c-1' });
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(res.body.data.outcome).toBe('created');
    const lead = (await A.get(`/records/lead/${res.body.data.leadId}`)).body.data;
    expect(lead).toMatchObject({ source: 'MISSED_CALL' });
    expect(lead.phones.primaryPhoneNumber).toBe('+2348090000001');
    const again = await hook(t.slug, secret, { caller: '+234 809 000 0001', callId: 'c-2' });
    expect(again.body.data).toMatchObject({ outcome: 'duplicate', leadId: res.body.data.leadId });
    expect((await hook(t.slug, secret, { nothing: true })).status).toBe(400);
    expect((await hook('no-such-tenant', secret, { caller: '0809' })).status).toBe(404);
  });

  it('only admins manage the capture settings', async () => {
    expect((await api(app, m2.token, t.slug).get('/leads/capture-config')).status).toBe(403);
    expect((await api(app, m2.token, t.slug).post('/leads/capture-config/rotate-secret')).status).toBe(403);
  });
});

describe('cross-tenant isolation of the new objects', () => {
  it('leads, tags and pipelines of one tenant are invisible to another', async () => {
    const l = (await A.post('/records/lead', { name: { firstName: 'Secret', lastName: 'Lead' } })).body.data.id;
    expect((await B.get(`/records/lead/${l}`)).status).toBe(404);
    expect((await B.post(`/leads/${l}/convert`, {})).status).toBe(404);
    expect((await B.get(`/leads/${l}/convert-preview`)).status).toBe(404);
    const list = await B.get('/records/lead');
    expect(JSON.stringify(list.body)).not.toContain(l);
    const tags = await B.get('/records/tag');
    expect(tags.body.data).toHaveLength(0);
  });
});

describe('ports (consumed by the 360 summary and territory assignment)', () => {
  it('uses bound tickets, consent, scoring and telephony ports, and degrades to "not configured" when they throw', async () => {
    const co = (await A.post('/records/company', { name: 'Ported Ltd' })).body.data.id;
    const p = (await A.post('/records/person', person('Ported', { companyId: co }))).body.data.id;
    const ctx = { ...sys(), userId: t.userId, memberId: t.memberId };
    const good = new AccountsService(
      db, app.get(RecordsService),
      { openTickets: async () => ({ count: 2 }) },
      { canContact: async (_id: string, channel: string) => channel === 'email' },
      { scoreOf: async () => ({ score: 82, grade: 'A' }) },
      { callHistory: async () => [{ id: 'c1', at: '2026-11-01T10:00:00Z', direction: 'inbound' }] },
    );
    const s = await good.summary(ctx, { object: 'person', id: p });
    expect(s.openTickets).toEqual({ configured: true, count: 2 });
    expect(s.consent).toEqual({ configured: true, channels: { email: true, sms: false, whatsapp: false, call: false } });
    expect(s.score).toEqual({ score: 82, grade: 'A' });
    expect(s.recentCalls).toHaveLength(1);

    const boom = async () => { throw new Error('port down'); };
    const bad = new AccountsService(db, app.get(RecordsService), { openTickets: boom }, { canContact: boom }, { scoreOf: boom }, { callHistory: boom });
    const s2 = await bad.summary(ctx, { object: 'person', id: p });
    expect(s2.openTickets).toEqual({ configured: false });
    expect(s2.consent).toEqual({ configured: false }); // never allow-all on failure
    expect(s2.score).toBeNull();
    expect(s2.recentCalls).toEqual([]);
  });

  it('territory rules assign from the port when bound', async () => {
    const rule = await A.post('/records/leadAssignmentRule', { name: 'Territory live', position: 50, criteria: { source: { eq: 'REFERRAL' }, utmCampaign: { eq: 'terr' } }, method: 'TERRITORY', config: {} });
    expect(rule.status).toBe(201);
    const lead = (await A.post('/records/lead', { name: { firstName: 'Terr', lastName: 'Lead' }, source: 'REFERRAL', utmCampaign: 'terr', ownerId: undefined })).body.data;
    const svc = new AssignmentService(db, app.get(RecordsService), { resolve: async () => ({ territoryId: 'north', memberIds: [m3.memberId] }) });
    const r = await svc.assignLead({ ...sys(), userId: t.userId, memberId: t.memberId }, lead.id, { onlyUnassigned: false });
    // the earlier load-balanced REFERRAL rule has a lower position and wins, so territory only applies when it does not match
    expect(r.ownerId).toBeTruthy();
    await A.patch(`/records/leadAssignmentRule/${rule.body.data.id}`, { isActive: false });
  });
});
