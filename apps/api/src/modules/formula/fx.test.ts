import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTenant, type S3Fixture } from '../../../test/s3-fixture';
import { FxService, StubFxProvider, buildFxConverter } from './fx';

let f: S3Fixture;
const svc = new FxService();
beforeAll(async () => {
  f = await createTenant();
});
afterAll(() => f.close());

describe('fx', () => {
  it('SQL function and in-memory converter agree (direct, inverse, via corporate, dated)', async () => {
    await f.db.withTenantTx(f.ctx, async (tx) => {
      await svc.setCorporateCurrency(tx, f.tenantId, 'NGN');
      await svc.upsertRates(tx, f.tenantId, [
        { date: '2026-01-01', base: 'USD', quote: 'NGN', rate: 1400, source: 'manual' },
        { date: '2026-06-01', base: 'USD', quote: 'NGN', rate: 1500, source: 'manual' },
        { date: '2026-06-01', base: 'EUR', quote: 'NGN', rate: 1650, source: 'manual' },
      ]);
      const conv = await svc.loadConverter(tx);
      const cases: [number, string, string, string, number | null][] = [
        [10, 'USD', 'NGN', '2026-03-01', 14000],
        [10, 'USD', 'NGN', '2026-07-01', 15000],
        [10, 'USD', 'NGN', '2025-12-31', null],
        [1500, 'NGN', 'USD', '2026-07-01', 1],
        [10, 'USD', 'EUR', '2026-07-01', (10 * 1500) / 1650],
        [5, 'USD', 'USD', '2026-07-01', 5],
        [5, 'USD', 'GBP', '2026-07-01', null],
      ];
      for (const [amt, from, to, on, expected] of cases) {
        const viaSql = await svc.convert(tx, amt, from, to, on);
        const viaTs = conv(amt, from, to, new Date(`${on}T00:00:00Z`));
        if (expected === null) {
          expect(viaSql).toBeNull();
          expect(viaTs).toBeNull();
        } else {
          expect(viaSql).toBeCloseTo(expected, 6);
          expect(viaTs).toBeCloseTo(expected, 6);
        }
      }
    });
  });

  it('manual admin ops and the stub provider', async () => {
    await f.db.withTenantTx(f.ctx, async (tx) => {
      expect(await svc.syncFromProvider(tx, f.tenantId, new StubFxProvider(), '2026-08-01', 'GBP', ['NGN', 'XXX'])).toBe(1);
      expect((await svc.listRates(tx, { base: 'GBP' }))[0]).toMatchObject({ quote: 'NGN', rate: 1900, source: 'stub' });
      await svc.deleteRate(tx, '2026-08-01', 'GBP', 'NGN');
      expect(await svc.listRates(tx, { base: 'GBP' })).toEqual([]);
      await expect(svc.upsertRates(tx, f.tenantId, [{ date: '2026-08-01', base: 'USD', quote: 'USD', rate: 1, source: 'm' }])).rejects.toThrow();
    });
  });

  it('is tenant-isolated', async () => {
    const other = await createTenant();
    await other.db.withTenantTx(other.ctx, async (tx) => {
      expect(await svc.listRates(tx)).toEqual([]);
    });
    await other.close();
  });

  it('pure converter: no triangulation without a corporate currency', () => {
    const c = buildFxConverter([{ date: '2026-01-01', base: 'USD', quote: 'NGN', rate: 2, source: 'm' }], null);
    expect(c(1, 'USD', 'NGN', new Date('2026-02-01'))).toBe(2);
    expect(c(1, 'NGN', 'EUR', new Date('2026-02-01'))).toBeNull();
  });
});
