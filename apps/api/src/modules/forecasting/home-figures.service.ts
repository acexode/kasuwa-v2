import { Inject, Injectable } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';
import { cumulative, teamTotals, type Amounts } from './forecast.logic';
import { FiscalService } from './fiscal.service';
import { ForecastService } from './forecast.service';
import {
  aggregateDeals, attentionDeals, calendarQuarter, convertMinor, homeWindows, sumOwners, todayIn, type AttentionDeal, type HomeRange, type Rates, type StageKinds,
} from './home-figures.logic';

const MAX_DEALS = 20_000;
const ATTENTION_SHOWN = 4;

export type HomeFigures = {
  range: HomeRange;
  currency: string;
  /** Fiscal quarter the quota belongs to (null when no fiscal calendar is set). */
  periodName: string | null;
  /** Windows the figures were computed over (inclusive dates in the workspace time zone). */
  windows: { closed: { from: string; to: string }; open: { from: string; to: string } };
  /** Currencies that had no stored rate to `currency`. While this is not empty the figures are incomplete and must not be shown as totals. */
  noRate: string[];
  /** Multiplier to `currency` per source currency, for converting other money on the page. */
  rates: Record<string, number>;
  me?: { memberId: string; amounts: Amounts; quota: number | null; attention: { count: number; items: AttentionItem[] } };
  team?: {
    amounts: Amounts; quota: number | null;
    leaderboard: { memberId: string; name: string; closed: number; quota: number | null }[];
    pipeline: { openCount: number; openTotal: number; stages: { stage: string; name: string; count: number; total: number }[] };
  };
};
export type AttentionItem = { id: string; name: string; stage: string; closeDate: string | null; amount: { amountMinor: string; currencyCode: string } | null; isRotting: boolean; rottingSince: string | null;
  /** Set when the deal has an amount in a currency with no rate to the chosen one (amount is then null). */
  noRateCurrency?: string };

/** Everything the rep and manager Home show, for one period and one currency, in a single read. */
@Injectable()
export class HomeFiguresService {
  constructor(
    private readonly db: DbService,
    private readonly fiscal: FiscalService,
    private readonly forecast: ForecastService,
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
  ) {}

  async figures(ctx: RequestContext, o: { range: HomeRange; currency?: string; scope: 'me' | 'team' }): Promise<HomeFigures> {
    const today = todayIn(ctx.timeZone);
    const [quarterPeriod, settings, base] = await Promise.all([
      this.fiscal.current(ctx, 'QUARTER', today),
      this.forecast.getSettings(ctx),
      this.db.withTenantTx(ctx, (tx) => row<{ c: string }>(tx, sql`select corporate_currency as c from fx_setting limit 1`)),
    ]);
    const currency = o.currency ?? base?.c ?? 'NGN';
    const quarter = quarterPeriod ? { from: quarterPeriod.startsOn, to: quarterPeriod.endsOn } : calendarQuarter(today);
    const windows = homeWindows(o.range, today, quarter);

    const kinds = await this.stageKinds(ctx);
    const fetchFrom = [windows.closed.from, windows.open.from].sort()[0]!;
    const fetchTo = [windows.closed.to, windows.open.to].sort().reverse()[0]!;
    // The quarter view reads through the same role roll-up and manager adjustments as the Forecast page, which needs everyone's deals.
    const viaForecast = o.range === 'quarter' && !!quarterPeriod;
    const teamDeals = o.scope === 'team' || viaForecast ? await this.deals(ctx, { closeDate: { between: [fetchFrom, fetchTo] } } as Filter) : [];
    const myDeals = o.scope === 'me'
      ? ctx.memberId ? await this.deals(ctx, { ownerId: { eq: ctx.memberId } } as Filter) : []
      : [];

    const quotas = quarterPeriod ? await this.userQuotas(ctx, quarterPeriod.id) : [];
    const currencies = new Set<string>();
    for (const d of [...teamDeals, ...myDeals]) if (d.amount?.currencyCode) currencies.add(d.amount.currencyCode);
    for (const q of quotas) currencies.add(q.currencyCode);
    const rates = await this.rates(ctx, [...currencies], currency, today);

    const agg = (list: typeof teamDeals) => aggregateDeals(list, { windows, kinds, stageMap: settings.stageMap, target: currency, rates });
    const noRate = new Set<string>();
    const quotaOf = (memberId: string): number | null => {
      const mine = quotas.filter((q) => q.ownerId === memberId);
      if (!mine.length) return null;
      let total = 0;
      for (const q of mine) {
        const v = convertMinor({ amountMinor: q.amountMinor, currencyCode: q.currencyCode }, currency, rates);
        if (v === null) noRate.add(q.currencyCode);
        else total += v;
      }
      return Math.round(total * windows.quotaShare);
    };

    const out: HomeFigures = {
      range: o.range, currency, periodName: quarterPeriod?.name ?? null, windows: { closed: windows.closed, open: windows.open }, noRate: [], rates: Object.fromEntries([...rates].filter(([, r]) => r !== null)) as Record<string, number>,
    };

    if (o.scope === 'me') {
      const a = agg(myDeals);
      a.noRate.forEach((c) => noRate.add(c));
      let mine = cumulative(a.perOwner.get(ctx.memberId ?? '') ?? { PIPELINE: 0, BEST_CASE: 0, COMMIT: 0, CLOSED: 0 });
      if (viaForecast) {
        const all = agg(teamDeals);
        all.noRate.forEach((c) => noRate.add(c));
        const view = await this.forecast.roleView(ctx, quarterPeriod!.id, all.perOwner);
        mine = view.rows.find((r) => r.memberId === ctx.memberId)?.forecast ?? cumulative(all.perOwner.get(ctx.memberId ?? '') ?? { PIPELINE: 0, BEST_CASE: 0, COMMIT: 0, CLOSED: 0 });
      }
      const list = attentionDeals(myDeals as AttentionDeal[], { today, windowEnd: windows.open.to, kinds });
      const items = list.slice(0, ATTENTION_SHOWN).map<AttentionItem>((d) => {
        const v = convertMinor(d.amount, currency, rates);
        if (d.amount?.amountMinor && v === null) noRate.add(d.amount.currencyCode ?? '');
        return {
          id: d.id!, name: String(d.name ?? ''), stage: String(d.stage ?? ''), closeDate: typeof d.closeDate === 'string' ? d.closeDate.slice(0, 10) : null,
          amount: v === null ? null : { amountMinor: String(v), currencyCode: currency }, isRotting: d.isRotting === true,
          rottingSince: typeof d.rottingSince === 'string' ? d.rottingSince : null,
          ...(d.amount?.amountMinor && v === null ? { noRateCurrency: d.amount.currencyCode ?? '' } : {}),
        };
      });
      out.me = { memberId: ctx.memberId ?? '', amounts: mine, quota: ctx.memberId ? quotaOf(ctx.memberId) : null, attention: { count: list.length, items } };
    } else {
      const a = agg(teamDeals);
      a.noRate.forEach((c) => noRate.add(c));
      const names = await this.memberNames(ctx);
      const quotaTotal = quotas.length ? [...new Set(quotas.map((q) => q.ownerId))].reduce<number>((s, id) => s + (quotaOf(id!) ?? 0), 0) : null;
      const board = [...a.perOwner.entries()]
        .filter((e): e is [string, Amounts] => e[0] !== null && names.has(e[0]))
        .map(([memberId, amounts]) => ({ memberId, name: names.get(memberId)!, closed: Math.round(amounts.CLOSED), quota: quotaOf(memberId) }))
        .sort((x, y) => y.closed - x.closed).slice(0, 5);
      let amounts = cumulative(sumOwners(a.perOwner));
      if (viaForecast) {
        const t = teamTotals((await this.forecast.roleView(ctx, quarterPeriod!.id, a.perOwner)).rows);
        amounts = { CLOSED: t.closed, COMMIT: t.commit, BEST_CASE: t.bestCase, PIPELINE: t.bestCase + t.pipeline };
      }
      out.team = {
        amounts, quota: quotaTotal,
        leaderboard: board,
        pipeline: {
          openCount: a.openCount, openTotal: Math.round(a.openTotal),
          stages: [...a.stages.entries()].map(([stage, s]) => ({ stage, name: kinds.names.get(stage) ?? stage, count: s.count, total: Math.round(s.total) })),
        },
      };
    }
    out.noRate = [...noRate].filter(Boolean).sort();
    return out;
  }

  /** Currencies the Home switch can offer beyond the workspace one and USD: any with a stored FX rate, plus those used by open deals. */
  async currencies(ctx: RequestContext): Promise<string[]> {
    const found = await this.db.withTenantTx(ctx, async (tx) => {
      const fx = await rows<{ c: string }>(tx, sql`select distinct c from (select base as c from fx_rate union select quote as c from fx_rate) x where c is not null`);
      const deals = await rows<{ c: string }>(tx, sql`select distinct amount->>'currencyCode' as c from opportunity
        where deleted_at is null and amount is not null and stage not in ('WON', 'LOST')
          and stage not in (select stage_key from pipeline_stage where stage_type in ('WON', 'LOST') and deleted_at is null)`);
      return [...fx, ...deals].map((r) => r.c).filter((c): c is string => typeof c === 'string' && /^[A-Z]{3}$/.test(c));
    });
    return [...new Set(found)].sort();
  }

  private async deals(ctx: RequestContext, filter: Filter) {
    const out: (AttentionDeal & { id: string; amount?: { amountMinor?: string; currencyCode?: string } | null })[] = [];
    for await (const page of iterateRecords(this.gateway, ctx, 'opportunity', { filter })) {
      out.push(...(page as typeof out));
      if (out.length >= MAX_DEALS) break;
    }
    return out;
  }

  private async stageKinds(ctx: RequestContext): Promise<StageKinds> {
    const st = await this.db.withTenantTx(ctx, (tx) => rows<{ stage_key: string; name: string; stage_type: string }>(tx, sql`
      select s.stage_key, s.name, s.stage_type from pipeline_stage s join pipeline p on p.id = s.pipeline_id
      where s.deleted_at is null and p.deleted_at is null order by p.is_default desc, p.created_at, s.position`));
    const won = new Set(['WON']);
    const lost = new Set(['LOST']);
    const names = new Map<string, string>();
    for (const s of st) {
      if (s.stage_type === 'WON') won.add(s.stage_key);
      if (s.stage_type === 'LOST') lost.add(s.stage_key);
      if (!names.has(s.stage_key)) names.set(s.stage_key, s.name);
    }
    return { won, lost, names };
  }

  private async userQuotas(ctx: RequestContext, periodId: string) {
    return this.db.withTenantTx(ctx, (tx) => rows<{ ownerId: string; amountMinor: string; currencyCode: string }>(tx, sql`
      select owner_id as "ownerId", amount_minor::text as "amountMinor", currency_code as "currencyCode" from quota
      where period_id = ${periodId} and owner_type = 'USER' and owner_id is not null and deleted_at is null`));
  }

  private async memberNames(ctx: RequestContext): Promise<Map<string, string>> {
    const r = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; name: string }>(tx, sql`
      select tm.id, coalesce(nullif(u.name, ''), u.email) as name from tenant_member tm join "user" u on u.id = tm.user_id where tm.status = 'active'`));
    return new Map(r.map((m) => [m.id, m.name]));
  }

  /** Stored rate (direct, inverse or via the corporate currency) as of today; null when none exists. */
  private async rates(ctx: RequestContext, from: string[], to: string, on: string): Promise<Rates> {
    const m = new Map<string, number | null>();
    await this.db.withTenantTx(ctx, async (tx) => {
      for (const c of from) {
        if (c === to) { m.set(c, 1); continue; }
        const r = await row<{ r: string | null }>(tx, sql`select kasuwa_fx_rate(${c}, ${to}, ${on}::date)::text as r`);
        m.set(c, r?.r == null ? null : Number(r.r));
      }
    });
    return m;
  }
}
