// W24-A phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '@/features/settings/fixture-data';

export const AGEING_BUCKETS = ['CURRENT', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS'] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];
type Buckets = Record<AgeingBucket, string>;

/**
 * Mirrors GET /invoices/ageing?asOf= (BillingService.ageing + buildAgeing): rows per customer and currency, totals per currency, all in minor units.
 * `companyNames` is what phase 2 resolves from the customer ids (the invoices overview already carries names).
 */
export type AgeingReport = {
  asOf: string;
  rows: { companyId: string | null; currency: string; buckets: Buckets; totalMinor: string }[];
  totals: Record<string, Buckets>;
  companyNames: Record<string, string>;
};

const b = (current: number, d30: number, d60: number, d90: number, d90p: number): Buckets => ({
  CURRENT: String(current * 100), D1_30: String(d30 * 100), D31_60: String(d60 * 100), D61_90: String(d90 * 100), D90_PLUS: String(d90p * 100),
});
const sum = (x: Buckets) => String(Object.values(x).reduce((s, v) => s + BigInt(v), 0n));
const row = (companyId: string, currency: string, buckets: Buckets) => ({ companyId, currency, buckets, totalMinor: sum(buckets) });

const rows = [
  row('c-dangote', 'NGN', b(12_500_000, 4_200_000, 0, 0, 0)),
  row('c-zenith', 'NGN', b(0, 3_800_000, 1_950_000, 0, 0)),
  row('c-jumia', 'NGN', b(2_750_000, 0, 0, 640_000, 1_120_000)),
  row('c-ecobank', 'NGN', b(0, 0, 5_400_000, 2_300_000, 0)),
  row('c-andela', 'USD', b(8_400, 1_200, 0, 0, 0)),
];
const totalsOf = (currency: string): Buckets => {
  const mine = rows.filter((r) => r.currency === currency);
  return Object.fromEntries(AGEING_BUCKETS.map((k) => [k, String(mine.reduce((s, r) => s + BigInt(r.buckets[k]), 0n))])) as Buckets;
};

export const ageingFixture = (v: FixtureVariant, asOf: string): AgeingReport => (v === 'empty'
  ? { asOf, rows: [], totals: {}, companyNames: {} }
  : {
    asOf, rows, totals: { NGN: totalsOf('NGN'), USD: totalsOf('USD') },
    companyNames: { 'c-dangote': 'Dangote Cement Plc', 'c-zenith': 'Zenith Foods Ltd', 'c-jumia': 'Jumia Nigeria', 'c-ecobank': 'Ecobank Nigeria', 'c-andela': 'Andela Nigeria' },
  });
