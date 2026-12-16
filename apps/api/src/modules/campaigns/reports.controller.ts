import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { badRequest } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { CampaignReportsService } from './reports.service';

/** Separate prefix from `campaigns/` so these never collide with `campaigns/:id`. */
@ApiTags('campaign-reports')
@Controller('campaign-reports')
@TenantRoute()
export class CampaignReportsController {
  constructor(private readonly reports: CampaignReportsService) {}

  @Get('compare')
  async compare(@Ctx() ctx: RequestContext, @Query('ids') ids?: string) {
    const list = (ids ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (list.some((i) => !/^[0-9a-f-]{36}$/i.test(i))) throw badRequest('ids must be a comma-separated list of campaign ids');
    return { data: await this.reports.compare(ctx, list) };
  }

  @Get('contact')
  async contact(@Ctx() ctx: RequestContext, @Query('email') email?: string, @Query('personId') personId?: string) {
    return { data: await this.reports.contactHistory(ctx, { email, personId }) };
  }

  @Get(':id')
  async overview(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.reports.overview(ctx, id) };
  }

  @Get(':id/links')
  async links(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.reports.links(ctx, id) };
  }

  @Get(':id/geography')
  async geography(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.reports.geography(ctx, id) };
  }

  @Get(':id/devices')
  async devices(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.reports.devices(ctx, id) };
  }

  @Get(':id/reasons')
  async reasons(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.reports.reasons(ctx, id) };
  }
}
