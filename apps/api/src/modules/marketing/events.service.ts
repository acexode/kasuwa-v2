import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { conflict, notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { writeTimeline } from '../workflows/timeline';

/** Attendance for marketing events. Registration itself is a form submission (see FormsService). */
@Injectable()
export class MarketingEventsService {
  constructor(private readonly db: DbService) {}

  async registrations(ctx: RequestContext, eventId: string, status?: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from marketing_event where id = ${eventId} and deleted_at is null`))) throw notFound('Event not found');
      return rows(tx, sql`select id, person_id as "personId", email, full_name as "fullName", status, checked_in_at as "checkedInAt", created_at as "registeredAt" from event_registration
        where event_id = ${eventId} and deleted_at is null ${status ? sql`and status = ${status}` : sql``} order by created_at limit 1000`);
    });
  }

  async stats(ctx: RequestContext, eventId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const ev = await row<{ capacity: number | null }>(tx, sql`select capacity from marketing_event where id = ${eventId} and deleted_at is null`);
      if (!ev) throw notFound('Event not found');
      const r = await row<Record<string, number>>(tx, sql`select count(*) filter (where status not in ('cancelled', 'declined', 'waitlist'))::int registered, count(*) filter (where status = 'attended')::int attended,
        count(*) filter (where status = 'no_show')::int "noShow", count(*) filter (where status = 'cancelled')::int cancelled from event_registration where event_id = ${eventId} and deleted_at is null`);
      const attendanceRate = r!.registered ? Math.round((r!.attended! / r!.registered) * 100) : 0;
      return { ...r!, capacity: ev.capacity, attendanceRate };
    });
  }

  /** Marks a registrant as attended (door check-in). Idempotent: a second scan keeps the first timestamp. */
  async checkIn(ctx: RequestContext, registrationId: string) {
    const r = await this.db.withTenantTx(ctx, async (tx) => {
      const reg = await row<{ id: string; status: string; person_id: string | null; event_id: string }>(tx, sql`select id, status, person_id, event_id from event_registration where id = ${registrationId} and deleted_at is null for update`);
      if (!reg) throw notFound('Registration not found');
      if (reg.status === 'cancelled') throw conflict('This registration was cancelled');
      await tx.execute(sql`update event_registration set status = 'attended', checked_in_at = coalesce(checked_in_at, now()), updated_at = now() where id = ${registrationId}`);
      if (reg.person_id && reg.status !== 'attended') await writeTimeline(tx, ctx, { name: 'marketing.event-attended', targetObject: 'person', targetId: reg.person_id, properties: { eventId: reg.event_id } });
      return reg;
    });
    return { id: r.id, status: 'attended' };
  }

  async cancel(ctx: RequestContext, registrationId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const x = await tx.execute(sql`update event_registration set status = 'cancelled', updated_at = now() where id = ${registrationId} and deleted_at is null and status in ('registered', 'confirmed')`);
      if (!x.rowCount) throw conflict('Only registered attendees can be cancelled');
    });
  }

  /** After an event ends, everyone still "registered" becomes a no-show. */
  async closeOut(ctx: RequestContext, eventId: string): Promise<{ noShows: number }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const ev = await row(tx, sql`select 1 from marketing_event where id = ${eventId} and deleted_at is null`);
      if (!ev) throw notFound('Event not found');
      const r = await tx.execute(sql`update event_registration set status = 'no_show', updated_at = now() where event_id = ${eventId} and deleted_at is null and status = 'registered'`);
      await tx.execute(sql`update marketing_event set status = 'completed', updated_at = now() where id = ${eventId}`);
      return { noShows: r.rowCount ?? 0 };
    });
  }
}
