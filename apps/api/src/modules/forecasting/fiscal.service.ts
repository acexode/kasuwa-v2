import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest, notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { standardYear, validateCustom, weekYear, type FiscalKind, type PeriodDef, type WeekPattern } from './fiscal.logic';

export type FiscalCalendar = { kind: 'STANDARD' | 'WEEKS' | 'CUSTOM'; startMonth: number; pattern: string | null; yearStart: string | null };
export type FiscalPeriod = { id: string; fiscalYear: number; kind: FiscalKind; number: number; name: string; startsOn: string; endsOn: string };

const PERIOD_COLS = sql`id, fiscal_year as "fiscalYear", kind, number, name, to_char(starts_on, 'YYYY-MM-DD') as "startsOn", to_char(ends_on, 'YYYY-MM-DD') as "endsOn"`;
export const DEFAULT_CALENDAR: FiscalCalendar = { kind: 'STANDARD', startMonth: 1, pattern: null, yearStart: null };

export type CalendarInput =
  | { kind: 'STANDARD'; startMonth: number; years: number[] }
  | { kind: 'WEEKS'; pattern: WeekPattern; years: { fiscalYear: number; yearStart: string }[] }
  | { kind: 'CUSTOM'; periods: PeriodDef[] };

@Injectable()
export class FiscalService {
  constructor(private readonly db: DbService) {}

  async getCalendar(ctx: RequestContext): Promise<FiscalCalendar> {
    const r = await this.db.withTenantTx(ctx, (tx) => row<FiscalCalendar>(tx, sql`select kind, start_month as "startMonth", pattern, to_char(year_start, 'YYYY-MM-DD') as "yearStart" from fiscal_calendar`));
    return r ?? DEFAULT_CALENDAR;
  }

  /**
   * Saves the calendar and (re)generates its periods. Existing period rows keep their id (upsert on kind/year/number) so
   * quotas pointing at them survive a re-generation; periods that are no longer produced are removed only if unused.
   */
  async setCalendar(ctx: RequestContext, input: CalendarInput): Promise<{ periods: number }> {
    const defs: PeriodDef[] = [];
    if (input.kind === 'STANDARD') for (const y of input.years) defs.push(...standardYear(y, input.startMonth));
    else if (input.kind === 'WEEKS') for (const y of input.years) defs.push(...weekYear(y.fiscalYear, y.yearStart, input.pattern));
    else {
      const errs = validateCustom(input.periods);
      if (errs.length) throw badRequest('Invalid custom periods', errs.map((message) => ({ field: 'periods', message })));
      defs.push(...input.periods);
    }
    return this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`insert into fiscal_calendar (tenant_id, kind, start_month, pattern, year_start)
        values (${ctx.tenantId}, ${input.kind}, ${input.kind === 'STANDARD' ? input.startMonth : 1}, ${input.kind === 'WEEKS' ? input.pattern : null}, ${input.kind === 'WEEKS' ? input.years[0]?.yearStart ?? null : null})
        on conflict (tenant_id) do update set kind = excluded.kind, start_month = excluded.start_month, pattern = excluded.pattern, year_start = excluded.year_start, updated_at = now()`);
      for (const d of defs) {
        await tx.execute(sql`insert into fiscal_period (tenant_id, fiscal_year, kind, number, name, starts_on, ends_on)
          values (${ctx.tenantId}, ${d.fiscalYear}, ${d.kind}, ${d.number}, ${d.name}, ${d.startsOn}, ${d.endsOn})
          on conflict (tenant_id, kind, fiscal_year, number) do update set name = excluded.name, starts_on = excluded.starts_on, ends_on = excluded.ends_on`);
      }
      const keep = new Set(defs.map((d) => `${d.kind}|${d.fiscalYear}|${d.number}`));
      const all = await rows<{ id: string; kind: string; fiscalYear: number; number: number }>(tx, sql`select id, kind, fiscal_year as "fiscalYear", number from fiscal_period`);
      for (const p of all) {
        if (keep.has(`${p.kind}|${p.fiscalYear}|${p.number}`)) continue;
        // Only drop stale periods when no quota or adjustment references them (the FK would cascade otherwise).
        const used = await row(tx, sql`select 1 from quota where period_id = ${p.id} union all select 1 from forecast_adjustment where period_id = ${p.id} limit 1`);
        if (!used) await tx.execute(sql`delete from fiscal_period where id = ${p.id}`);
      }
      return { periods: defs.length };
    });
  }

  list(ctx: RequestContext, filter: { kind?: FiscalKind; year?: number } = {}): Promise<FiscalPeriod[]> {
    return this.db.withTenantTx(ctx, (tx) => rows<FiscalPeriod>(tx, sql`select ${PERIOD_COLS} from fiscal_period
      where (${filter.kind ?? null}::text is null or kind = ${filter.kind ?? null}) and (${filter.year ?? null}::int is null or fiscal_year = ${filter.year ?? null})
      order by starts_on, kind`));
  }

  async get(ctx: RequestContext, id: string): Promise<FiscalPeriod> {
    const p = await this.db.withTenantTx(ctx, (tx) => row<FiscalPeriod>(tx, sql`select ${PERIOD_COLS} from fiscal_period where id = ${id}`));
    if (!p) throw notFound('Fiscal period not found');
    return p;
  }

  /** The period of `kind` containing `date` (default: today). */
  async current(ctx: RequestContext, kind: FiscalKind, date = new Date().toISOString().slice(0, 10)): Promise<FiscalPeriod | null> {
    return (await this.db.withTenantTx(ctx, (tx) => row<FiscalPeriod>(tx, sql`select ${PERIOD_COLS} from fiscal_period where kind = ${kind} and starts_on <= ${date}::date and ends_on >= ${date}::date`))) ?? null;
  }
}
