import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../src/modules/forecasting/home-figures.logic';
import { addMember, api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let other: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
let rep: { token: string; memberId: string };
let R: ReturnType<typeof api>;

const today = new Date().toISOString().slice(0, 10);
const money = (n: number, c = 'NGN') => ({ amountMinor: String(n), currencyCode: c });
const home = (a: ReturnType<typeof api>, q: string) => a.get(`/forecast/home?${q}`);
let quarterId: string;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  other = await signup(app);
  A = api(app, t.token, t.slug);
  B = api(app, other.token, other.slug);
  rep = await addMember(app, t, { role: 'Member' });
  R = api(app, rep.token, t.slug);
  expect((await A.raw('put', '/fiscal/calendar').send({ kind: 'STANDARD', startMonth: 1, years: [new Date().getUTCFullYear()] })).status).toBe(200);
  quarterId = (await A.get('/fiscal/current?kind=QUARTER')).body.data.id;
  await A.post('/records/quota', { name: 'Rep quota', ownerType: 'USER', ownerId: t.memberId, periodId: quarterId, amountMinor: 9_200_000 });
  const mk = (name: string, stage: string, amount: object | null, closeDate: string, extra: object = {}) =>
    A.post('/records/opportunity', { name, stage, ...(stage === 'WON' ? { winLossReason: 'OTHER' } : {}), ...(amount ? { amount } : {}), closeDate, ownerId: t.memberId, ...extra });
  expect((await mk('Won yesterday', 'WON', money(1_000_000), addDays(today, -1))).status).toBe(201);
  expect((await mk('Won long ago', 'WON', money(5_000_000), addDays(today, -20))).status).toBe(201);
  expect((await mk('Commit soon', 'NEGOTIATION', money(400_000), addDays(today, 2))).status).toBe(201);
  expect((await mk('Usd proposal', 'PROPOSAL', money(1_000, 'USD'), addDays(today, 3))).status).toBe(201);
  expect((await mk('Overdue', 'DISCOVERY', money(80_000), addDays(today, -3))).status).toBe(201);
});
afterAll(async () => {
  await app.close();
});

describe('GET /forecast/home', () => {
  it('rejects a bad range, currency or scope', async () => {
    expect((await home(A, 'range=year')).status).toBe(400);
    expect((await home(A, 'range=7d&currency=dollars')).status).toBe(400);
    expect((await home(A, 'range=7d&scope=all')).status).toBe(400);
  });

  it('scopes every figure by the period (won looks back, open looks ahead)', async () => {
    const d1 = (await home(A, 'range=today&scope=team&currency=NGN')).body.data;
    expect(d1.team.amounts.CLOSED).toBe(0);
    const d7 = (await home(A, 'range=7d&scope=team&currency=NGN')).body.data;
    expect(d7.team.amounts.CLOSED).toBe(1_000_000);
    expect(d7.team.pipeline.stages.find((s: { stage: string }) => s.stage === 'NEGOTIATION')).toMatchObject({ count: 1, total: 400_000 });
    const d30 = (await home(A, 'range=30d&scope=team&currency=NGN')).body.data;
    expect(d30.team.amounts.CLOSED).toBe(6_000_000);
    expect(d30.windows.closed.from).toBe(addDays(today, -29));
    // Quota is the quarter's, scaled to the window.
    expect(d7.team.quota).toBeLessThan(d30.team.quota);
    expect(d30.team.quota).toBeLessThan(9_200_000);
  });

  it('converts with stored FX rates and reports a currency with no rate instead of a wrong total', async () => {
    const before = (await home(A, 'range=7d&scope=team&currency=NGN')).body.data;
    expect(before.noRate).toEqual(['USD']);
    expect(before.team.amounts.COMMIT).toBe(1_000_000 + 400_000); // the USD deal is left out, flagged

    const put = await A.raw('put', '/fx/rates').send({ rates: [{ date: addDays(today, -1), base: 'USD', quote: 'NGN', rate: 1500 }] });
    expect(put.status).toBe(200);
    const ngn = (await home(A, 'range=7d&scope=team&currency=NGN')).body.data;
    expect(ngn.noRate).toEqual([]);
    expect(ngn.team.amounts.BEST_CASE).toBe(1_000_000 + 400_000 + 1_000 * 1500);

    const usd = (await home(A, 'range=7d&scope=team&currency=USD')).body.data;
    expect(usd.currency).toBe('USD');
    expect(usd.noRate).toEqual([]);
    expect(usd.team.amounts.CLOSED).toBeCloseTo(1_000_000 / 1500, -1);
    expect(usd.rates.NGN).toBeCloseTo(1 / 1500, 8);
    expect(usd.team.pipeline.openTotal).toBeCloseTo(400_000 / 1500 + 1_000, -1);
  });

  it('gives a rep their own figures, quota and the deals that need attention in the window', async () => {
    const me = (await home(A, 'range=7d&scope=me&currency=NGN')).body.data.me;
    expect(me.amounts.CLOSED).toBe(1_000_000);
    expect(me.quota).toBeGreaterThan(0);
    expect(me.attention.count).toBe(1);
    expect(me.attention.items[0]).toMatchObject({ name: 'Overdue', amount: { amountMinor: '80000', currencyCode: 'NGN' } });
    const inUsd = (await home(A, 'range=7d&scope=me&currency=USD')).body.data.me;
    expect(Number(inUsd.attention.items[0].amount.amountMinor)).toBe(Math.round(80_000 / 1500));
    expect(inUsd.attention.items[0].amount.currencyCode).toBe('USD');
    // The rep has no deals of their own.
    const theirs = (await home(R, 'range=7d&scope=me')).body.data.me;
    expect(theirs.amounts.CLOSED).toBe(0);
    expect(theirs.attention.count).toBe(0);
  });

  it('builds the leaderboard from closed deals and does not leak across tenants', async () => {
    const lb = (await home(A, 'range=30d&scope=team&currency=NGN')).body.data.team.leaderboard;
    expect(lb[0]).toMatchObject({ memberId: t.memberId, closed: 6_000_000 });
    expect(lb[0].quota).toBeGreaterThan(0);
    const theirs = (await home(B, 'range=quarter&scope=team')).body.data;
    expect(theirs.team.leaderboard).toEqual([]);
    expect(theirs.team.pipeline.openCount).toBe(0);
  });
});

describe('Home quarter view agrees with the Forecast page', () => {
  it('shows the same commit, with manager adjustments, for the same quarter', async () => {
    const c = await signup(app);
    const C = api(app, c.token, c.slug);
    expect((await C.raw('put', '/fiscal/calendar').send({ kind: 'STANDARD', startMonth: 1, years: [new Date().getUTCFullYear()] })).status).toBe(200);
    const q = (await C.get('/fiscal/current?kind=QUARTER')).body.data.id as string;
    await C.post('/records/quota', { name: 'Quota', ownerType: 'USER', ownerId: c.memberId, periodId: q, amountMinor: 9_000_000 });
    const mk = (name: string, stage: string, n: number, closeDate: string) =>
      C.post('/records/opportunity', { name, stage, ...(stage === 'WON' ? { winLossReason: 'OTHER' } : {}), amount: money(n), closeDate, ownerId: c.memberId });
    expect((await mk('Won', 'WON', 1_000_000, today)).status).toBe(201);
    expect((await mk('Commit', 'NEGOTIATION', 400_000, addDays(today, 1))).status).toBe(201);
    const fc = async () => (await C.get(`/forecast?periodId=${q}`)).body.data;

    // Raw deals first.
    let f = await fc();
    let me = (await home(C, 'range=quarter&scope=me&currency=NGN')).body.data.me;
    let team = (await home(C, 'range=quarter&scope=team&currency=NGN')).body.data.team;
    expect(me.amounts.COMMIT).toBe(f.rows.find((r: { memberId: string }) => r.memberId === c.memberId).forecast.COMMIT);
    expect(team.amounts.COMMIT).toBe(f.totals.commit);
    expect(f.totals.commit).toBe(1_400_000);

    // A manager adjustment moves both.
    const adj = await C.post('/forecast/adjustments', { periodId: q, memberId: c.memberId, category: 'COMMIT', amountMinor: 2_500_000 });
    expect(adj.status).toBe(201);
    f = await fc();
    me = (await home(C, 'range=quarter&scope=me&currency=NGN')).body.data.me;
    team = (await home(C, 'range=quarter&scope=team&currency=NGN')).body.data.team;
    expect(f.totals.commit).toBe(3_500_000);
    expect(me.amounts.COMMIT).toBe(3_500_000);
    expect(team.amounts.COMMIT).toBe(3_500_000);
    // Rolling windows stay on raw deal data.
    expect((await home(C, 'range=7d&scope=team&currency=NGN')).body.data.team.amounts.COMMIT).toBe(1_400_000);
  });
});

describe('GET /forecast/home/currencies', () => {
  it('lists currencies with a stored rate or used by open deals, and nothing from another tenant', async () => {
    const c = await signup(app);
    const C = api(app, c.token, c.slug);
    expect((await C.get('/forecast/home/currencies')).body.data).toEqual([]);
    expect((await C.raw('put', '/fx/rates').send({ rates: [{ date: addDays(today, -1), base: 'EUR', quote: 'NGN', rate: 1700 }] })).status).toBe(200);
    expect((await C.post('/records/opportunity', { name: 'Pounds', stage: 'PROPOSAL', amount: money(500, 'GBP'), closeDate: addDays(today, 5), ownerId: c.memberId })).status).toBe(201);
    expect((await C.post('/records/opportunity', { name: 'Dollars won', stage: 'WON', winLossReason: 'OTHER', amount: money(500, 'USD'), closeDate: addDays(today, -1), ownerId: c.memberId })).status).toBe(201);
    expect((await C.get('/forecast/home/currencies')).body.data).toEqual(['EUR', 'GBP', 'NGN']);
    expect((await B.get('/forecast/home/currencies')).body.data).not.toContain('GBP');
  });
});
