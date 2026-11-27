import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { AdvancedChartService } from './advanced-chart.service';
import { WidgetDataQuerySchema } from './dashboard.schemas';
import { JoinedReportBodySchema, JoinedReportDefSchema } from './joined-report.logic';
import { JoinedReportService } from './joined-report.service';

@ApiTags('reports')
@Controller()
@TenantRoute()
export class JoinedReportsController {
  constructor(private readonly joined: JoinedReportService, private readonly advanced: AdvancedChartService) {}

  @Get('joined-reports')
  async list(@Ctx() ctx: RequestContext) {
    return { data: await this.joined.list(ctx) };
  }

  @Post('joined-reports')
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(JoinedReportBodySchema, body, 'Joined report');
    return { data: await this.joined.create(ctx, b.name, b.definition) };
  }

  /** Runs a definition without saving it (report builder preview). */
  @Post('joined-reports/preview')
  @HttpCode(200)
  async preview(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.joined.run(ctx, parse(JoinedReportDefSchema, body, 'Joined report')) };
  }

  @Get('joined-reports/:id')
  async get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.joined.get(ctx, id) };
  }

  @Patch('joined-reports/:id')
  async update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().trim().min(1).max(200).optional(), definition: JoinedReportDefSchema.optional() }), body, 'Joined report');
    return { data: await this.joined.update(ctx, id, b) };
  }

  @Delete('joined-reports/:id')
  @HttpCode(204)
  async remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.joined.remove(ctx, id);
  }

  @Post('joined-reports/:id/run')
  @HttpCode(200)
  async run(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.joined.runSaved(ctx, id) };
  }

  /** Gauge, heatmap, cohort and advanced funnel charts. Body: `{ kind, object, ... }` (see advanced-charts.ts). */
  @Post('charts/advanced')
  @HttpCode(200)
  async chart(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = (body ?? {}) as { kind?: string };
    const spec = this.advanced.parse(String(b.kind ?? ''), body);
    return { data: await this.advanced.run(ctx, spec, parse(WidgetDataQuerySchema, body ?? {}, 'Chart').filters) };
  }
}
