import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { FilterSchema } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { badRequest, parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { ChartService } from './chart.service';
import {
  ChartRequestSchema, CreateDashboardSchema, CreateWidgetSchema, LayoutSchema, ReportBodySchema, ScheduleSchema,
  UpdateDashboardSchema, UpdateReportSchema, UpdateWidgetSchema, WidgetDataQuerySchema,
} from './dashboard.schemas';
import { DashboardService } from './dashboard.service';
import { ReportService } from './report.service';
import { ScheduleService } from './schedule.service';

const FormatSchema = z.enum(['CSV', 'XLSX', 'PDF']);

@ApiTags('dashboards')
@Controller()
@TenantRoute()
export class DashboardsController {
  constructor(
    private readonly dashboards: DashboardService,
    private readonly charts: ChartService,
    private readonly reports: ReportService,
    private readonly schedules: ScheduleService,
  ) {}

  // ---- dashboards ----
  @Get('dashboards')
  async list(@Ctx() ctx: RequestContext) {
    return { data: await this.dashboards.list(ctx) };
  }

  @Post('dashboards')
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.dashboards.create(ctx, parse(CreateDashboardSchema, body, 'Dashboard')) };
  }

  @Get('dashboards/:id')
  async get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.dashboards.get(ctx, id) };
  }

  @Patch('dashboards/:id')
  async update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.dashboards.update(ctx, id, parse(UpdateDashboardSchema, body, 'Dashboard')) };
  }

  @Delete('dashboards/:id')
  @HttpCode(204)
  async remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.dashboards.remove(ctx, id);
  }

  @Post('dashboards/:id/duplicate')
  async duplicate(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.dashboards.duplicate(ctx, id) };
  }

  @Put('dashboards/:id/layout')
  @HttpCode(204)
  async layout(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.dashboards.saveLayout(ctx, id, parse(LayoutSchema, body, 'Layout'));
  }

  @Post('dashboards/:id/widgets')
  async addWidget(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.dashboards.addWidget(ctx, id, parse(CreateWidgetSchema, body, 'Widget')) };
  }

  @Patch('dashboard-widgets/:id')
  async updateWidget(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.dashboards.updateWidget(ctx, id, parse(UpdateWidgetSchema, body, 'Widget')) };
  }

  @Delete('dashboard-widgets/:id')
  @HttpCode(204)
  async removeWidget(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.dashboards.removeWidget(ctx, id);
  }

  /** Optional body `{ filters }` overrides the dashboard's stored filters (live filter bar before saving). */
  @Post('dashboard-widgets/:id/data')
  @HttpCode(200)
  async widgetData(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const q = parse(WidgetDataQuerySchema, body ?? {}, 'Query');
    return { data: await this.dashboards.widgetData(ctx, id, q.filters) };
  }

  @Post('charts/data')
  @HttpCode(200)
  async chartData(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const req = parse(ChartRequestSchema, body, 'Chart');
    const filters = parse(WidgetDataQuerySchema, body ?? {}, 'Chart').filters;
    return { data: await this.charts.run(ctx, req, filters) };
  }

  // ---- reports ----
  @Get('reports')
  async listReports(@Ctx() ctx: RequestContext) {
    return { data: await this.reports.list(ctx) };
  }

  @Post('reports')
  async createReport(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.reports.create(ctx, parse(ReportBodySchema, body, 'Report')) };
  }

  @Get('reports/:id')
  async getReport(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.reports.get(ctx, id) };
  }

  @Patch('reports/:id')
  async updateReport(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.reports.update(ctx, id, parse(UpdateReportSchema, body, 'Report')) };
  }

  @Delete('reports/:id')
  @HttpCode(204)
  async removeReport(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.reports.remove(ctx, id);
  }

  @Post('reports/:id/run')
  @HttpCode(200)
  async runReport(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const filter = body && typeof body === 'object' && 'filter' in body ? parse(FilterSchema, (body as { filter: unknown }).filter, 'filter') : undefined;
    const { result, totalRows, truncated } = await this.reports.run(ctx, id, filter);
    return { data: result, meta: { totalRows, truncated } };
  }

  @Get('reports/:id/export')
  async exportReport(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('format') format = 'CSV', @Res() res: Response) {
    const f = FormatSchema.safeParse(String(format).toUpperCase());
    if (!f.success) throw badRequest('format must be CSV, XLSX or PDF');
    const file = await this.reports.render(ctx, id, f.data);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.content);
  }

  // ---- scheduled delivery ----
  @Get('report-schedules')
  async listSchedules(@Ctx() ctx: RequestContext) {
    return { data: await this.schedules.list(ctx) };
  }

  @Post('report-schedules')
  async createSchedule(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.schedules.create(ctx, parse(ScheduleSchema, body, 'Schedule')) };
  }

  @Patch('report-schedules/:id')
  async toggleSchedule(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { isActive } = parse(z.object({ isActive: z.boolean() }), body);
    return { data: await this.schedules.setActive(ctx, id, isActive) };
  }

  @Post('report-schedules/:id/send')
  @HttpCode(204)
  async sendNow(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.schedules.deliver(ctx.tenantId, id);
  }

  @Delete('report-schedules/:id')
  @HttpCode(204)
  async removeSchedule(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.schedules.remove(ctx, id);
  }
}
