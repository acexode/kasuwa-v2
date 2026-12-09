// W24-A phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../fixture-data';

/** Mirrors GET /fx/settings (FxService.getSettings). */
export type FxSettings = { corporateCurrency: string; provider: string };
/** Mirrors GET /fx/rates (FxService.listRates): `date` is a YYYY-MM-DD day. */
export type FxRate = { date: string; base: string; quote: string; rate: number; source: string };
/** The date of the last sync is the newest rate whose source is not "manual"; phase 2 derives it the same way from GET /fx/rates. */
export type CurrencyData = { settings: FxSettings; rates: FxRate[] };

export const CURRENCIES = ['NGN', 'USD', 'EUR', 'GBP', 'GHS', 'KES', 'ZAR', 'XOF'] as const;

const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

export const currencyFixture = (v: FixtureVariant): CurrencyData => (v === 'empty'
  ? { settings: { corporateCurrency: 'NGN', provider: 'manual' }, rates: [] }
  : {
    settings: { corporateCurrency: 'NGN', provider: 'stub' },
    rates: [
      { date: day(0), base: 'USD', quote: 'NGN', rate: 1538.4, source: 'stub' },
      { date: day(0), base: 'EUR', quote: 'NGN', rate: 1652.1, source: 'stub' },
      { date: day(0), base: 'GBP', quote: 'NGN', rate: 1944.75, source: 'stub' },
      { date: day(3), base: 'USD', quote: 'GHS', rate: 15.62, source: 'manual' },
      { date: day(9), base: 'USD', quote: 'NGN', rate: 1521.0, source: 'stub' },
    ],
  });

export const lastSyncDate = (rates: FxRate[]): string | null => rates.filter((r) => r.source !== 'manual').map((r) => r.date).sort().at(-1) ?? null;
