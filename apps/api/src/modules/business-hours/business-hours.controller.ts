import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { BusinessHoursService } from './business-hours.service';

const hm = z.string().regex(/^\d{1,2}:\d{2}$/);
const win = z.tuple([hm, hm]);
const weekly = z.object({ sun: z.array(win), mon: z.array(win), tue: z.array(win), wed: z.array(win), thu: z.array(win), fri: z.array(win), sat: z.array(win) }).partial();
const calendar = z.object({ name: z.string().min(1).max(120), timeZone: z.string().optional(), weekly: weekly.optional(), holidaySetId: z.string().uuid().nullable().optional(), isDefault: z.boolean().optional() });
const holiday = z.object({ name: z.string().min(1).max(120), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), closesAtMin: z.number().int().min(0).max(1440).nullable().optional() });

@ApiTags('business-hours')
@Controller('business-hours')
export class BusinessHoursController {
  constructor(private readonly svc: BusinessHoursService, private readonly perms: PermissionService) {}

  private admin(ctx: RequestContext): void { this.perms.assertFlag(ctx, PermissionFlag.SERVICE_ADMIN); }

  @Get('calendars')
  @TenantRoute()
  async calendars(@Ctx() ctx: RequestContext) { return { data: await this.svc.listCalendarsFor(ctx) }; }

  @Post('calendars')
  @TenantRoute()
  async createCalendar(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.svc.createCalendar(ctx, parse(calendar, body)) };
  }

  @Get('calendars/:id')
  @TenantRoute()
  async getCalendar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.getCalendar(ctx, id) }; }

  @Patch('calendars/:id')
  @TenantRoute()
  async updateCalendar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.svc.updateCalendar(ctx, id, parse(calendar.partial(), body)) };
  }

  @Delete('calendars/:id')
  @TenantRoute()
  async deleteCalendar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.admin(ctx);
    await this.svc.deleteCalendar(ctx, id);
    return { data: { id } };
  }

  @Get('calendars/:id/preview')
  @TenantRoute()
  async preview(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('minutes') minutes?: string, @Query('from') from?: string) {
    const m = parse(z.coerce.number().int().min(0).max(525600), minutes ?? '60');
    return { data: await this.svc.preview(ctx, id, m, from ? new Date(from) : undefined) };
  }

  @Get('holiday-sets')
  @TenantRoute()
  async sets(@Ctx() ctx: RequestContext) { return { data: await this.svc.listHolidaySets(ctx) }; }

  @Post('holiday-sets')
  @TenantRoute()
  async createSet(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.svc.createHolidaySet(ctx, parse(z.object({ name: z.string().min(1), country: z.string().max(2).optional(), seedNigeriaYear: z.number().int().min(2000).max(2100).optional() }), body)) };
  }

  @Delete('holiday-sets/:id')
  @TenantRoute()
  async deleteSet(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.admin(ctx);
    await this.svc.deleteHolidaySet(ctx, id);
    return { data: { id } };
  }

  @Get('holiday-sets/:id/holidays')
  @TenantRoute()
  async holidays(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('year') year?: string) {
    return { data: await this.svc.listHolidays(ctx, id, year ? parse(z.coerce.number().int(), year) : undefined) };
  }

  @Post('holiday-sets/:id/holidays')
  @TenantRoute()
  async addHoliday(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.svc.addHoliday(ctx, id, parse(holiday, body)) };
  }

  @Delete('holiday-sets/:id/holidays/:holidayId')
  @TenantRoute()
  async deleteHoliday(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('holidayId', ParseUUIDPipe) holidayId: string) {
    this.admin(ctx);
    await this.svc.deleteHoliday(ctx, id, holidayId);
    return { data: { id: holidayId } };
  }

  @Post('holiday-sets/:id/generate-nigeria')
  @TenantRoute()
  async generate(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.svc.generateNigeria(ctx, id, parse(z.object({ year: z.number().int().min(2000).max(2100) }), body).year) };
  }
}
