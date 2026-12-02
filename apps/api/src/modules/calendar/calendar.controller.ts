import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseFilters } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { badRequest, parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { MailErrorFilter } from '../mail-common/error-filter';
import { BookingService } from './booking.service';
import { CalendarService } from './calendar.service';
import { DbService, rows } from '../../core/db/db.service';
import { sql } from 'drizzle-orm';

const eventSchema = z.object({
  calendarChannelId: z.string().uuid().optional(), title: z.string().min(1), description: z.string().optional(), location: z.string().optional(),
  startsAt: z.coerce.date(), endsAt: z.coerce.date(), timeZone: z.string().optional(), attendees: z.array(z.object({ email: z.string().email(), name: z.string().optional() })).default([]),
  recurrence: z.string().regex(/^FREQ=/).optional(), conference: z.boolean().optional(), organizerEmail: z.string().email().optional(),
  links: z.array(z.object({ object: z.string(), recordId: z.string().uuid() })).optional(),
});
const rule = z.object({ day: z.number().int().min(0).max(6), start: z.string(), end: z.string() });
const pageSchema = z.object({
  slug: z.string(), title: z.string().min(1), description: z.string().optional(), durationMinutes: z.number().int().optional(), bufferBeforeMinutes: z.number().int().min(0).optional(),
  bufferAfterMinutes: z.number().int().min(0).optional(), minNoticeMinutes: z.number().int().min(0).optional(), maxDaysAhead: z.number().int().min(1).optional(), timeZone: z.string().optional(),
  availability: z.array(rule), hostEmail: z.string().email(), isActive: z.boolean().optional(), whatsappEnabled: z.boolean().optional(),
  questions: z.array(z.object({ id: z.string().min(1).max(40), label: z.string().min(1).max(200), required: z.boolean() })).max(12).optional(),
});

@ApiTags('calendar')
@Controller()
@UseFilters(MailErrorFilter)
export class CalendarController {
  constructor(private readonly cal: CalendarService, private readonly booking: BookingService, private readonly db: DbService) {}

  @Get('calendar/channels')
  @TenantRoute()
  async channels(@Ctx() ctx: RequestContext) {
    return {
      data: await this.db.withTenantTx(ctx, (tx) =>
        rows(tx, sql`select c.id, c.handle, c.contact_auto_creation, c.exclude_private, c.is_sync_enabled, c.last_synced_at from calendar_channel c join connected_account a on a.id = c.connected_account_id where c.tenant_id = ${ctx.tenantId} and (a.owner_member_id is null or a.owner_member_id = ${ctx.memberId})`),
      ),
    };
  }

  @Patch('calendar/channels/:id')
  @TenantRoute()
  async patchChannel(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ contactAutoCreation: z.enum(['as_participant_and_organizer', 'as_participant', 'as_organizer', 'none']), excludePrivate: z.boolean(), isSyncEnabled: z.boolean() }).partial(), body);
    await this.db.withTenantTx(ctx, (tx) =>
      tx.execute(sql`update calendar_channel c set contact_auto_creation = coalesce(${b.contactAutoCreation ?? null}, c.contact_auto_creation), exclude_private = coalesce(${b.excludePrivate ?? null}, c.exclude_private), is_sync_enabled = coalesce(${b.isSyncEnabled ?? null}, c.is_sync_enabled)
        from connected_account a where c.id = ${id} and c.tenant_id = ${ctx.tenantId} and a.id = c.connected_account_id and (a.owner_member_id = ${ctx.memberId} or a.owner_member_id is null)`),
    );
    return { data: { id } };
  }

  @Post('calendar/channels/:id/sync')
  @TenantRoute()
  async sync(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.cal.syncChannel(ctx, id) };
  }

  @Get('calendar/events')
  @TenantRoute()
  async mine(@Ctx() ctx: RequestContext, @Query('from') from?: string, @Query('to') to?: string) {
    const f = from ? new Date(from) : new Date();
    const t = to ? new Date(to) : new Date(f.getTime() + 14 * 86400000);
    if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) throw badRequest('from/to must be ISO dates');
    return { data: await this.cal.mine(ctx, f, t) };
  }

  @Get('records/:object/:id/events')
  @TenantRoute()
  async forRecord(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string) {
    return { data: await this.cal.forRecord(ctx, object, id) };
  }

  @Post('calendar/events')
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.cal.createEvent(ctx, parse(eventSchema, body)) };
  }

  @Post('calendar/events/:id/cancel')
  @TenantRoute()
  async cancel(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.cal.cancelEvent(ctx, id);
    return { data: { id } };
  }

  // Booking pages (admin) ---------------------------------------------------------
  @Get('booking-pages')
  @TenantRoute()
  async pages(@Ctx() ctx: RequestContext) {
    return { data: await this.booking.listPages(ctx) };
  }

  @Post('booking-pages')
  @TenantRoute()
  async createPage(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.booking.createPage(ctx, parse(pageSchema, body)) };
  }

  @Patch('booking-pages/:id')
  @TenantRoute()
  async updatePage(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    await this.booking.updatePage(ctx, id, parse(pageSchema.partial(), body));
    return { data: { id } };
  }

  @Delete('booking-pages/:id')
  @TenantRoute()
  async deletePage(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.booking.deletePage(ctx, id);
    return { data: { id } };
  }

  @Get('booking-pages/:id/bookings')
  @TenantRoute()
  async bookings(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.booking.listBookings(ctx, id) };
  }
}
