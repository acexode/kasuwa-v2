import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import {
  addBusinessMinutes, ALWAYS_OPEN, businessMinutesBetween, isOpen, isValidTimeZone, nextOpen, weeklyFromInput, weeklyToInput,
  type BusinessCalendar, type HolidayRule, type WeeklyInput,
} from './business-time';
import { nigeriaHolidays } from './holidays';
import type { BusinessCalendarInfo, BusinessHoursPort } from './ports';

type CalRow = { id: string; name: string; time_zone: string; weekly: WeeklyInput; holiday_set_id: string | null; is_default: boolean; created_at: string; updated_at: string };
type HolRow = { id: string; holiday_set_id: string; name: string; on_date: string; closes_at_min: number | null };

const DEFAULT_WEEK: WeeklyInput = { mon: [['09:00', '17:00']], tue: [['09:00', '17:00']], wed: [['09:00', '17:00']], thu: [['09:00', '17:00']], fri: [['09:00', '17:00']] };

const view = (c: CalRow) => ({ id: c.id, name: c.name, timeZone: c.time_zone, weekly: c.weekly, holidaySetId: c.holiday_set_id, isDefault: c.is_default, createdAt: toIso(c.created_at), updatedAt: toIso(c.updated_at) });
const holView = (h: HolRow) => ({ id: h.id, holidaySetId: h.holiday_set_id, name: h.name, date: h.on_date, closesAtMin: h.closes_at_min });

/**
 * Business-hours calendars and holiday sets, plus the DB-backed implementation of BUSINESS_HOURS_PORT.
 * The first read in a tenant seeds a Lagos Mon-Fri 09:00-17:00 calendar with the Nigerian public holidays.
 */
@Injectable()
export class BusinessHoursService implements BusinessHoursPort {
  constructor(private readonly db: DbService) {}

  // ---- seeding ------------------------------------------------------------------------------------------------

  /** Idempotent: creates the default holiday set and calendar when the tenant has none. */
  async ensureDefaults(tx: Tx, tenantId: string): Promise<void> {
    const have = await row(tx, sql`select 1 from business_calendar limit 1`);
    if (have) return;
    const set = await row<{ id: string }>(tx, sql`insert into holiday_set (tenant_id, name, country) values (${tenantId}, 'Nigeria public holidays', 'NG') returning id`);
    const year = new Date().getUTCFullYear();
    for (let y = year - 1; y <= year + 2; y++) await this.insertHolidays(tx, tenantId, set!.id, nigeriaHolidays(y));
    await tx.execute(sql`insert into business_calendar (tenant_id, name, time_zone, weekly, holiday_set_id, is_default)
      values (${tenantId}, 'Standard hours (Lagos)', 'Africa/Lagos', ${JSON.stringify(DEFAULT_WEEK)}::jsonb, ${set!.id}, true)`);
  }

  private async insertHolidays(tx: Tx, tenantId: string, setId: string, list: { name: string; date: string }[]): Promise<number> {
    let n = 0;
    for (const h of list) {
      const r = await tx.execute(sql`insert into holiday (tenant_id, holiday_set_id, name, on_date) values (${tenantId}, ${setId}, ${h.name}, ${h.date}::date) on conflict do nothing`);
      n += r.rowCount ?? 0;
    }
    return n;
  }

  // ---- calendars ----------------------------------------------------------------------------------------------

  async listCalendarsFor(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.ensureDefaults(tx, ctx.tenantId);
      return (await rows<CalRow>(tx, sql`select * from business_calendar order by is_default desc, name`)).map(view);
    });
  }

  async getCalendar(ctx: RequestContext, id: string) {
    const c = await this.db.withTenantTx(ctx, (tx) => row<CalRow>(tx, sql`select * from business_calendar where id = ${id}`));
    if (!c) throw notFound('Calendar not found');
    return view(c);
  }

  private validate(input: { timeZone?: string; weekly?: WeeklyInput }): void {
    if (input.timeZone !== undefined && !isValidTimeZone(input.timeZone)) throw badRequest('Unknown time zone', [{ field: 'timeZone', message: `"${input.timeZone}" is not an IANA time zone` }]);
    if (input.weekly) {
      try { weeklyFromInput(input.weekly); } catch (e) { throw badRequest((e as Error).message, [{ field: 'weekly', message: (e as Error).message }]); }
    }
  }

  async createCalendar(ctx: RequestContext, input: { name: string; timeZone?: string; weekly?: WeeklyInput; holidaySetId?: string | null; isDefault?: boolean }) {
    this.validate(input);
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.ensureDefaults(tx, ctx.tenantId);
      if (input.holidaySetId) await this.assertSet(tx, input.holidaySetId);
      if (input.isDefault) await tx.execute(sql`update business_calendar set is_default = false where is_default`);
      const c = await row<CalRow>(tx, sql`insert into business_calendar (tenant_id, name, time_zone, weekly, holiday_set_id, is_default)
        values (${ctx.tenantId}, ${input.name}, ${input.timeZone ?? 'Africa/Lagos'}, ${JSON.stringify(input.weekly ?? DEFAULT_WEEK)}::jsonb, ${input.holidaySetId ?? null}, ${input.isDefault ?? false}) returning *`);
      return view(c!);
    });
  }

  async updateCalendar(ctx: RequestContext, id: string, input: { name?: string; timeZone?: string; weekly?: WeeklyInput; holidaySetId?: string | null; isDefault?: boolean }) {
    this.validate(input);
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<CalRow>(tx, sql`select * from business_calendar where id = ${id} for update`);
      if (!cur) throw notFound('Calendar not found');
      if (input.holidaySetId) await this.assertSet(tx, input.holidaySetId);
      if (input.isDefault === false && cur.is_default) throw badRequest('A tenant must keep one default calendar; make another calendar the default instead');
      if (input.isDefault) await tx.execute(sql`update business_calendar set is_default = false where is_default and id <> ${id}`);
      const c = await row<CalRow>(tx, sql`update business_calendar set
          name = ${input.name ?? cur.name}, time_zone = ${input.timeZone ?? cur.time_zone},
          weekly = ${JSON.stringify(input.weekly ?? cur.weekly)}::jsonb,
          holiday_set_id = ${input.holidaySetId === undefined ? cur.holiday_set_id : input.holidaySetId},
          is_default = ${input.isDefault ?? cur.is_default}, updated_at = now()
        where id = ${id} returning *`);
      return view(c!);
    });
  }

  async deleteCalendar(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<CalRow>(tx, sql`select * from business_calendar where id = ${id}`);
      if (!cur) throw notFound('Calendar not found');
      if (cur.is_default) throw conflict('The default calendar cannot be deleted');
      await tx.execute(sql`delete from business_calendar where id = ${id}`);
    });
  }

  // ---- holiday sets -------------------------------------------------------------------------------------------

  private async assertSet(tx: Tx, id: string): Promise<void> {
    if (!(await row(tx, sql`select 1 from holiday_set where id = ${id}`))) throw badRequest('Unknown holiday set', [{ field: 'holidaySetId', message: 'Not found' }]);
  }

  async listHolidaySets(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.ensureDefaults(tx, ctx.tenantId);
      return (await rows<{ id: string; name: string; country: string | null; holidays: number }>(tx, sql`select s.id, s.name, s.country, (select count(*)::int from holiday h where h.holiday_set_id = s.id) as holidays from holiday_set s order by s.name`))
        .map((s) => ({ id: s.id, name: s.name, country: s.country, holidays: s.holidays }));
    });
  }

  async createHolidaySet(ctx: RequestContext, input: { name: string; country?: string; seedNigeriaYear?: number }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const s = await row<{ id: string }>(tx, sql`insert into holiday_set (tenant_id, name, country) values (${ctx.tenantId}, ${input.name}, ${input.country ?? null}) returning id`);
      if (input.seedNigeriaYear) await this.insertHolidays(tx, ctx.tenantId, s!.id, nigeriaHolidays(input.seedNigeriaYear));
      return { id: s!.id, name: input.name, country: input.country ?? null };
    });
  }

  async deleteHolidaySet(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from holiday_set where id = ${id}`);
      if (!r.rowCount) throw notFound('Holiday set not found');
    });
  }

  async listHolidays(ctx: RequestContext, setId: string, year?: number) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.assertSet(tx, setId).catch(() => { throw notFound('Holiday set not found'); });
      const list = year
        ? await rows<HolRow>(tx, sql`select * from holiday where holiday_set_id = ${setId} and extract(year from on_date) = ${year} order by on_date`)
        : await rows<HolRow>(tx, sql`select * from holiday where holiday_set_id = ${setId} order by on_date`);
      return list.map(holView);
    });
  }

  /** Movable holidays (Eid, Mawlid) are announced per year: admins add them here as dates. */
  async addHoliday(ctx: RequestContext, setId: string, input: { name: string; date: string; closesAtMin?: number | null }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.assertSet(tx, setId).catch(() => { throw notFound('Holiday set not found'); });
      const h = await row<HolRow>(tx, sql`insert into holiday (tenant_id, holiday_set_id, name, on_date, closes_at_min)
        values (${ctx.tenantId}, ${setId}, ${input.name}, ${input.date}::date, ${input.closesAtMin ?? null})
        on conflict (holiday_set_id, on_date, name) do update set closes_at_min = excluded.closes_at_min returning *`);
      return holView(h!);
    });
  }

  async deleteHoliday(ctx: RequestContext, setId: string, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from holiday where id = ${id} and holiday_set_id = ${setId}`);
      if (!r.rowCount) throw notFound('Holiday not found');
    });
  }

  /** Adds the computed Nigerian holidays for a year (Islamic holidays still need entering by hand). */
  async generateNigeria(ctx: RequestContext, setId: string, year: number): Promise<{ added: number }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.assertSet(tx, setId).catch(() => { throw notFound('Holiday set not found'); });
      return { added: await this.insertHolidays(tx, ctx.tenantId, setId, nigeriaHolidays(year)) };
    });
  }

  // ---- arithmetic (BUSINESS_HOURS_PORT) -----------------------------------------------------------------------

  async loadCalendar(tenantId: string, calendarId?: string | null, tx?: Tx): Promise<BusinessCalendar> {
    const run = async (t: Tx): Promise<BusinessCalendar> => {
      let c = calendarId ? await row<CalRow>(t, sql`select * from business_calendar where id = ${calendarId}`) : undefined;
      c ??= await row<CalRow>(t, sql`select * from business_calendar where is_default`);
      if (!c) {
        await this.ensureDefaults(t, tenantId);
        c = await row<CalRow>(t, sql`select * from business_calendar where is_default`);
      }
      if (!c) return ALWAYS_OPEN();
      const holidays = new Map<string, HolidayRule>();
      if (c.holiday_set_id) {
        for (const h of await rows<HolRow>(t, sql`select * from holiday where holiday_set_id = ${c.holiday_set_id}`)) {
          const key = String(h.on_date).slice(0, 10);
          const prev = holidays.get(key);
          const rule: HolidayRule = h.closes_at_min === null ? { closed: true } : { closed: false, closesAtMin: h.closes_at_min };
          if (!prev || (!prev.closed && rule.closed)) holidays.set(key, rule);
        }
      }
      return { timeZone: c.time_zone, weekly: weeklyFromInput(c.weekly), holidays };
    };
    return tx ? run(tx) : this.db.withTenantTx(systemContext(tenantId), run);
  }

  async addBusinessTime(tenantId: string, start: Date, minutes: number, calendarId?: string | null): Promise<Date> {
    return addBusinessMinutes(await this.loadCalendar(tenantId, calendarId), start, minutes);
  }
  async businessMinutesBetween(tenantId: string, from: Date, to: Date, calendarId?: string | null): Promise<number> {
    return businessMinutesBetween(await this.loadCalendar(tenantId, calendarId), from, to);
  }
  async isBusinessOpen(tenantId: string, at: Date, calendarId?: string | null): Promise<boolean> {
    return isOpen(await this.loadCalendar(tenantId, calendarId), at);
  }
  async nextOpenTime(tenantId: string, at: Date, calendarId?: string | null): Promise<Date> {
    return nextOpen(await this.loadCalendar(tenantId, calendarId), at);
  }
  async listCalendars(tenantId: string): Promise<BusinessCalendarInfo[]> {
    return this.db.withTenantTx(systemContext(tenantId), async (tx) => {
      await this.ensureDefaults(tx, tenantId);
      return (await rows<CalRow>(tx, sql`select * from business_calendar order by is_default desc, name`)).map((c) => ({ id: c.id, name: c.name, timeZone: c.time_zone, isDefault: c.is_default }));
    });
  }

  /** Dry-run for the admin UI: what due time would a policy of N minutes produce from now. */
  async preview(ctx: RequestContext, calendarId: string, minutes: number, from = new Date()) {
    await this.getCalendar(ctx, calendarId);
    const cal = await this.loadCalendar(ctx.tenantId, calendarId);
    return { from: from.toISOString(), minutes, due: addBusinessMinutes(cal, from, minutes).toISOString(), open: isOpen(cal, from), weekly: weeklyToInput(cal.weekly) };
  }

}
