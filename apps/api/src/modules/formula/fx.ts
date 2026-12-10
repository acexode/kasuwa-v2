import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { FxConverter } from '../metadata-advanced/expr';
import { row, rows, type Tx } from '../../core/db/db.service';

export type FxRateRow = { date: string; base: string; quote: string; rate: number; source: string };

/** Pluggable rate source (e.g. a central-bank feed). The default driver returns fixed demo rates. */
export type FxRateProvider = {
  readonly name: string;
  fetchRates(date: string, base: string, quotes: string[]): Promise<{ quote: string; rate: number }[]>;
};

export class StubFxProvider implements FxRateProvider {
  readonly name = 'stub';
  constructor(private readonly table: Record<string, number> = { 'USD/NGN': 1500, 'EUR/NGN': 1650, 'GBP/NGN': 1900, 'USD/EUR': 0.92 }) {}
  async fetchRates(_date: string, base: string, quotes: string[]) {
    return quotes.flatMap((q) => (this.table[`${base}/${q}`] ? [{ quote: q, rate: this.table[`${base}/${q}`]! }] : []));
  }
}

/**
 * In-memory twin of kasuwa_fx_rate(): direct rate on or before the date, else the inverse, else via the corporate currency.
 * Used by the TypeScript evaluator (validation rules, stored values) so it agrees with the SQL function.
 */
export function buildFxConverter(rates: FxRateRow[], corporate: string | null): FxConverter {
  const byPair = new Map<string, FxRateRow[]>();
  for (const r of rates) {
    const k = `${r.base}/${r.quote}`;
    if (!byPair.has(k)) byPair.set(k, []);
    byPair.get(k)!.push(r);
  }
  for (const list of byPair.values()) list.sort((a, b) => (a.date < b.date ? 1 : -1)); // newest first
  const latest = (base: string, quote: string, on: string) => byPair.get(`${base}/${quote}`)?.find((r) => r.date <= on)?.rate;
  const rate = (from: string, to: string, on: string, depth = 0): number | null => {
    if (from === to) return 1;
    const direct = latest(from, to, on);
    if (direct !== undefined) return direct;
    const inv = latest(to, from, on);
    if (inv !== undefined) return 1 / inv;
    if (!corporate || depth > 0 || corporate === from || corporate === to) return null;
    const a = rate(from, corporate, on, 1);
    const b = rate(corporate, to, on, 1);
    return a === null || b === null ? null : a * b;
  };
  return (amount, from, to, on) => {
    const r = rate(from, to, on.toISOString().slice(0, 10));
    return r === null ? null : amount * r;
  };
}

@Injectable()
export class FxService {
  async getSettings(tx: Tx): Promise<{ corporateCurrency: string; provider: string; lastSyncedAt: string | null }> {
    const r = await row<{ corporate_currency: string; provider: string; last_synced_at: string | null }>(tx, sql`select corporate_currency, provider, last_synced_at from fx_setting limit 1`);
    return { corporateCurrency: r?.corporate_currency ?? 'NGN', provider: r?.provider ?? 'manual', lastSyncedAt: r?.last_synced_at ? new Date(r.last_synced_at).toISOString() : null };
  }

  async setCorporateCurrency(tx: Tx, tenantId: string, currency: string): Promise<void> {
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Currency must be an ISO 4217 code');
    await tx.execute(sql`insert into fx_setting (tenant_id, corporate_currency) values (${tenantId}, ${currency})
      on conflict (tenant_id) do update set corporate_currency = excluded.corporate_currency, updated_at = now()`);
  }

  async upsertRates(tx: Tx, tenantId: string, list: FxRateRow[]): Promise<number> {
    for (const r of list) {
      if (r.base === r.quote || !(r.rate > 0)) throw new Error(`Invalid rate ${r.base}/${r.quote}`);
      await tx.execute(sql`insert into fx_rate (tenant_id, rate_date, base, quote, rate, source)
        values (${tenantId}, ${r.date}::date, ${r.base}, ${r.quote}, ${r.rate}, ${r.source})
        on conflict (tenant_id, base, quote, rate_date) do update set rate = excluded.rate, source = excluded.source`);
    }
    return list.length;
  }

  async deleteRate(tx: Tx, date: string, base: string, quote: string): Promise<void> {
    await tx.execute(sql`delete from fx_rate where rate_date = ${date}::date and base = ${base} and quote = ${quote}`);
  }

  async listRates(tx: Tx, filter: { base?: string; quote?: string; limit?: number } = {}): Promise<FxRateRow[]> {
    const r = await rows<{ rate_date: string; base: string; quote: string; rate: string; source: string }>(
      tx,
      sql`select rate_date::text, base, quote, rate::text, source from fx_rate
          where (${filter.base ?? null}::text is null or base = ${filter.base ?? null})
            and (${filter.quote ?? null}::text is null or quote = ${filter.quote ?? null})
          order by rate_date desc, base, quote limit ${filter.limit ?? 200}`,
    );
    return r.map((x) => ({ date: x.rate_date, base: x.base, quote: x.quote, rate: Number(x.rate), source: x.source }));
  }

  async convert(tx: Tx, amount: number, from: string, to: string, on: string): Promise<number | null> {
    const r = await row<{ v: string | null }>(tx, sql`select kasuwa_fx_convert(${amount}::numeric, ${from}, ${to}, ${on}::date)::text as v`);
    return r?.v == null ? null : Number(r.v);
  }

  async syncFromProvider(tx: Tx, tenantId: string, provider: FxRateProvider, date: string, base: string, quotes: string[]): Promise<number> {
    const fetched = await provider.fetchRates(date, base, quotes);
    const n = await this.upsertRates(tx, tenantId, fetched.map((f) => ({ date, base, quote: f.quote, rate: f.rate, source: provider.name })));
    await tx.execute(sql`insert into fx_setting (tenant_id, provider, last_synced_at) values (${tenantId}, ${provider.name}, now())
      on conflict (tenant_id) do update set provider = excluded.provider, last_synced_at = excluded.last_synced_at, updated_at = now()`);
    return n;
  }

  /** Loads the tenant's rates into a synchronous converter for the TypeScript evaluator. */
  async loadConverter(tx: Tx): Promise<FxConverter> {
    const [rates, settings] = await Promise.all([this.listRates(tx, { limit: 50000 }), this.getSettings(tx)]);
    return buildFxConverter(rates, settings.corporateCurrency);
  }
}
