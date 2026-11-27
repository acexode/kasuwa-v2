import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type Redis from 'ioredis';
import { DbService } from '../../core/db/db.service';
import { makeDb, makeRedis, makeTenant, TestTenant } from '../../../test/s7/helpers';
import { UsageService } from './usage.service';
import { bucketFor } from './windows';

let dbs: DbService;
let redis: Redis;
let usage: UsageService;
let t: TestTenant;

beforeAll(async () => {
  dbs = makeDb();
  redis = makeRedis();
  usage = new UsageService(dbs, redis);
  t = await makeTenant(dbs, 'usage');
});
afterAll(async () => {
  redis.disconnect();
  await dbs.onApplicationShutdown();
});

describe('windows', () => {
  it('aligns buckets', () => {
    const now = Date.UTC(2026, 10, 27, 10, 30, 15);
    expect(bucketFor('minute', 1, now).startMs).toBe(Date.UTC(2026, 10, 27, 10, 30));
    expect(bucketFor('month', 1, now).endMs).toBe(Date.UTC(2026, 11, 1));
    expect(new Date(bucketFor('week', 1, now).startMs).getUTCDay()).toBe(1);
  });
});

describe('usage limits', () => {
  it('enforces a rate limit and consumes atomically', async () => {
    await usage.upsertLimit(t.tenantId, { kind: 'rate', metric: 'api_request', subjectType: 'tenant', subjectId: null, windowUnit: 'minute', maxValue: 3 });
    const results = await Promise.all(Array.from({ length: 6 }, () => usage.check({ tenantId: t.tenantId, metric: 'api_request' })));
    expect(results.filter((r) => r.allowed)).toHaveLength(3);
    const denied = results.find((r) => !r.allowed)!;
    expect(denied.reason).toBe('rate_limited');
    expect(denied.retryAfterMs).toBeGreaterThan(0);
  });

  it('enforces a quota advanced by record(), and honours expiring overrides', async () => {
    const limit = await usage.upsertLimit(t.tenantId, { kind: 'quota', metric: 'email_sent', subjectType: 'tenant', subjectId: null, windowUnit: 'day', maxValue: 10 });
    expect((await usage.check({ tenantId: t.tenantId, metric: 'email_sent', quantity: 5 })).allowed).toBe(true);
    await usage.record({ tenantId: t.tenantId, kind: 'email_sent', quantity: 8 });
    const over = await usage.check({ tenantId: t.tenantId, metric: 'email_sent', quantity: 5 });
    expect(over).toMatchObject({ allowed: false, reason: 'quota_exceeded', used: 8, limit: 10 });
    await usage.addOverride(t.tenantId, limit.id, 100, new Date(Date.now() + 60_000));
    expect((await usage.check({ tenantId: t.tenantId, metric: 'email_sent', quantity: 5 })).allowed).toBe(true);
    await usage.addOverride(t.tenantId, limit.id, 1000, new Date(Date.now() - 1000));
  });

  it('scopes limits to a subject (per agent)', async () => {
    const agentA = '11111111-1111-4111-8111-111111111111';
    const agentB = '22222222-2222-4222-8222-222222222222';
    await usage.upsertLimit(t.tenantId, { kind: 'rate', metric: 'agent_run', subjectType: 'agent', subjectId: null, windowUnit: 'hour', maxValue: 2 });
    for (let i = 0; i < 2; i++) expect((await usage.check({ tenantId: t.tenantId, metric: 'agent_run', subjects: [{ type: 'agent', id: agentA }] })).allowed).toBe(true);
    expect((await usage.check({ tenantId: t.tenantId, metric: 'agent_run', subjects: [{ type: 'agent', id: agentA }] })).allowed).toBe(false);
    expect((await usage.check({ tenantId: t.tenantId, metric: 'agent_run', subjects: [{ type: 'agent', id: agentB }] })).allowed).toBe(true);
  });

  it('enforces stock gauges', async () => {
    const l = await usage.upsertLimit(t.tenantId, { kind: 'stock', metric: 'seats', subjectType: 'tenant', subjectId: null, windowUnit: null, maxValue: 5 });
    await usage.setStock(t.tenantId, l.id, t.tenantId, 5);
    expect((await usage.check({ tenantId: t.tenantId, metric: 'seats' })).reason).toBe('stock_exceeded');
  });
});

describe('credits', () => {
  it('deducts from soonest-expiring grants first and reports uncovered', async () => {
    const t2 = await makeTenant(dbs, 'credits');
    await usage.grant(t2.tenantId, 'topup', 100);
    await usage.grant(t2.tenantId, 'trial', 10, { expiresAt: new Date(Date.now() + 86400000) });
    const r = await usage.record({ tenantId: t2.tenantId, kind: 'workflow_run', quantity: 20 });
    expect(r.credits).toBe(20);
    const bal = await usage.balance(t2.tenantId);
    expect(bal.balance).toBe(90);
    const trial = (bal.grants as Array<{ kind: string; remaining: string }>).find((g) => g.kind === 'trial')!;
    expect(Number(trial.remaining)).toBe(0);
    const over = await usage.record({ tenantId: t2.tenantId, kind: 'workflow_run', quantity: 100 });
    expect(over.uncovered).toBe(10);
    expect((await usage.check({ tenantId: t2.tenantId, metric: 'workflow_run' })).reason).toBe('no_credits');
  });

  it('prices credits in tenant currency', async () => {
    await usage.setRateTable(t.tenantId, { custom_kind: 2 }, { creditPriceMinor: 250, currency: 'NGN' });
    expect(await usage.priceMinor(t.tenantId, 4)).toEqual({ currency: 'NGN', amountMinor: 1000 });
  });

  it('caps rollover', async () => {
    const t3 = await makeTenant(dbs, 'roll');
    await usage.setRateTable(t3.tenantId, {}, { rolloverCap: 30 });
    await usage.grant(t3.tenantId, 'plan', 100, { expiresAt: new Date(Date.now() - 1000) });
    expect(await usage.rolloverExpired(t3.tenantId)).toBe(30);
    expect((await usage.balance(t3.tenantId)).balance).toBe(30);
  });

  it('enforces per-member allowances', async () => {
    const t4 = await makeTenant(dbs, 'allow');
    await usage.grant(t4.tenantId, 'topup', 1000);
    await usage.setAllowance(t4.tenantId, t4.memberId, 5);
    expect((await usage.check({ tenantId: t4.tenantId, metric: 'workflow_run', memberId: t4.memberId })).allowed).toBe(true);
    await usage.record({ tenantId: t4.tenantId, kind: 'workflow_run', quantity: 6, memberId: t4.memberId });
    expect((await usage.check({ tenantId: t4.tenantId, metric: 'workflow_run', memberId: t4.memberId })).reason).toBe('member_allowance_exceeded');
    const s = (await usage.summary(t4.tenantId)) as { byKind: Array<{ kind: string }> };
    expect(s.byKind[0]?.kind).toBe('workflow_run');
  });
});
