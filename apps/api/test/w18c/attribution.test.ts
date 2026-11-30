import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { row, rows } from '../../src/core/db/db.service';
import { api, signup, startApp, type TestTenant } from '../helpers/app';
import { exec, mkPerson, q } from '../w44/helpers';

let app: NestExpressApplication;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
let currency = 'NGN';
let promo = '';

beforeAll(async () => {
  app = await startApp();
  a = await signup(app, 'W18C Attribution');
  b = await signup(app, 'W18C Other');
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
  currency = (await q<{ c: string }>(app, a.tenantId, (tx) => row(tx, sql`select default_currency as c from tenant where id = ${a.tenantId}`) as never)).c;
});
afterAll(async () => {
  await app?.close();
});

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();
async function won(person: string, name: string, amountMinor: string): Promise<string> {
  const r = await A.post('/records/opportunity', { name, stage: 'WON', winLossReason: 'FEATURES', amount: { amountMinor, currencyCode: currency }, closeDate: day(0).slice(0, 10), pointOfContactId: person });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data.id as string;
}

describe('attribution report', () => {
  let p1: string;
  let p2: string;
  let p3: string;

  beforeAll(async () => {
    p1 = await mkPerson(A, { first: 'One', last: 'Touched', phone: '8031110001' });
    p2 = await mkPerson(A, { first: 'Two', last: 'Touched', phone: '8031110002' });
    p3 = await mkPerson(A, { first: 'Three', last: 'Cold', phone: '8031110003' });
    promo = (await q<{ id: string }[]>(app, a.tenantId, (tx) => rows(tx, sql`insert into broadcast (tenant_id, name, channel) values (${a.tenantId}, 'Promo blast', 'whatsapp') returning id`) as never))[0]!.id;
    await exec(app, a.tenantId, sql`insert into broadcast_delivery (tenant_id, broadcast_id, person_id, phone, status, sent_at) values (${a.tenantId}, ${promo}, ${p1}, '2348031110001', 'sent', ${day(-5)}), (${a.tenantId}, ${promo}, ${p2}, '2348031110002', 'sent', ${day(-3)})`);
    await exec(app, a.tenantId, sql`insert into marketing_touch (tenant_id, person_id, source, medium, campaign, channel, touched_at) values (${a.tenantId}, ${p1}, 'google', 'cpc', 'Spring search', 'web', ${day(-10)})`);
    await won(p1, 'Deal one', '10000000');
    await won(p2, 'Deal two', '5000000');
    await won(p3, 'Deal three', '2000000');
  });

  it('credits touches to won deals under every model and counts deals with no touch', async () => {
    const r = (await A.get('/marketing/attribution/overview?period=q0')).body.data;
    expect(r.currencyCode).toBe(currency);
    expect(r.totals).toMatchObject({ wonDeals: 3, wonMinor: 17_000_000, touchedDeals: 2, touchedMinor: 15_000_000, untouchedDeals: 1, untouchedMinor: 2_000_000 });
    const promoRow = r.campaigns.find((c: { key: string }) => c.key === `broadcast:${promo}`);
    // Deal one: Spring search then Promo. Deal two: Promo only.
    expect(promoRow.credit).toMatchObject({ first: 5_000_000, last: 15_000_000, linear: 10_000_000, u_shaped: 10_000_000 });
    expect(promoRow).toMatchObject({ dealsWon: 2, contacts: 2, kind: 'broadcast', channel: 'whatsapp' });
    const spring = r.campaigns.find((c: { name: string }) => c.name === 'Spring search');
    expect(spring.credit).toMatchObject({ first: 10_000_000, last: 0, linear: 5_000_000 });
    // Every model hands out the same total: only the split between campaigns changes.
    for (const m of ['first', 'last', 'linear', 'u_shaped']) expect(r.campaigns.reduce((n: number, c: { credit: Record<string, number> }) => n + c.credit[m]!, 0)).toBeCloseTo(15_000_000, 0);
    expect(r.channels.find((c: { channel: string }) => c.channel === 'whatsapp').credit.linear).toBe(10_000_000);
    expect(r.typicalPath.length).toBeGreaterThan(0);
    expect(r.modelShare.channel).toBe('whatsapp');
  });

  it('adds recorded spend to the totals and to the campaign it belongs to', async () => {
    expect((await A.post('/marketing/attribution/costs', { refType: 'broadcast', refId: promo, label: 'Agency fee', amountMinor: '250000' })).status).toBe(201);
    expect((await A.post('/marketing/attribution/costs', { refType: 'other', label: 'Print', amountMinor: '100000' })).status).toBe(201);
    expect((await A.post('/marketing/attribution/costs', { refType: 'event', label: 'x', amountMinor: '-5' })).status).toBe(400);
    const r = (await A.get('/marketing/attribution/overview?period=q0')).body.data;
    expect(r.campaigns.find((c: { key: string }) => c.key === `broadcast:${promo}`).costMinor).toBeGreaterThanOrEqual(250_000);
    expect(r.totals.spendMinor).toBeGreaterThanOrEqual(350_000);
    expect((await A.get('/marketing/attribution/costs')).body.data).toHaveLength(2);
  });

  it('shows where one campaign sits in the paths of the deals it touched', async () => {
    const r = (await A.get(`/marketing/attribution/campaigns/${encodeURIComponent(`broadcast:${promo}`)}?period=q0`)).body.data;
    expect(r).toMatchObject({ name: 'Promo blast', dealsTouched: 2, started: 1, closed: 2, middle: 0, contacts: 2 });
    const one = r.deals.find((d: { name: string }) => d.name === 'Deal one');
    expect(one.path.map((s: { mine: boolean }) => s.mine)).toEqual([false, true]);
    expect(one.credit.linear).toBe(5_000_000);
    expect((await A.get('/marketing/attribution/campaigns/broadcast%3A00000000-0000-4000-8000-000000000001')).status).toBe(404);
    expect((await A.get('/marketing/attribution/campaigns/nonsense')).status).toBe(400);
  });

  it('rejects a bad period and keeps tenants apart', async () => {
    expect((await A.get('/marketing/attribution/overview?period=forever')).status).toBe(400);
    const other = (await B.get('/marketing/attribution/overview')).body.data;
    expect(other.totals).toMatchObject({ wonDeals: 0, spendMinor: 0 });
    expect(other.campaigns).toEqual([]);
    expect((await B.get(`/marketing/attribution/campaigns/${encodeURIComponent(`broadcast:${promo}`)}`)).status).toBe(404);
    expect((await B.get('/marketing/attribution/costs')).body.data).toEqual([]);
  });
});
