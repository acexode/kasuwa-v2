import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { AccountsService } from './accounts.service';
import { PipelinesService } from './pipelines.service';
import { RottingService } from './rotting.service';

const Uuid = new ParseUUIDPipe();
const Tick = z.object({ done: z.boolean() });

@ApiTags('sales')
@Controller('sales')
@TenantRoute()
export class SalesController {
  constructor(
    private readonly pipelines: PipelinesService,
    private readonly accounts: AccountsService,
    private readonly rotting: RottingService,
    private readonly permissions: PermissionService,
  ) {}

  private admin(ctx: RequestContext): void {
    this.permissions.assertFlag(ctx, PermissionFlag.SALES_ADMIN);
  }

  // ---- pipelines
  @Get('pipelines') @ApiOperation({ summary: 'Opportunity pipelines with stages (seeds the default on first use)' })
  async listPipelines(@Ctx() ctx: RequestContext, @Query('includeInactive') inactive?: string) {
    return { data: await this.pipelines.list(ctx, { includeInactive: inactive === 'true' }) };
  }

  @Post('pipelines') async createPipeline(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.pipelines.create(ctx, body) };
  }

  @Get('pipelines/:id') async getPipeline(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    return { data: await this.pipelines.get(ctx, id) };
  }

  @Patch('pipelines/:id') async updatePipeline(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.pipelines.update(ctx, id, body) };
  }

  @Delete('pipelines/:id') @HttpCode(204) async deletePipeline(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    this.admin(ctx);
    await this.pipelines.remove(ctx, id);
  }

  @Put('pipelines/:id/stages') async replaceStages(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.pipelines.replaceStages(ctx, id, (body as { stages?: unknown })?.stages) };
  }

  @Get('pipelines/:id/board') @ApiOperation({ summary: 'Per-stage counts, totals and weighted totals' })
  async board(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    return { data: await this.pipelines.board(ctx, id) };
  }

  @Post('rotting/scan') @HttpCode(200) @ApiOperation({ summary: 'Flag rotting deals now (the worker also runs this on a schedule)' })
  async scan(@Ctx() ctx: RequestContext) {
    this.admin(ctx);
    return { data: { flagged: await this.rotting.scan(ctx.tenantId) } };
  }

  // ---- accounts and contacts
  @Get('accounts/:id/hierarchy') async hierarchy(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    return { data: await this.accounts.hierarchy(ctx, id) };
  }

  @Get('accounts/:id/relationship-map') async accountMap(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    return { data: await this.accounts.relationshipMap(ctx, { object: 'company', id }) };
  }

  @Get('accounts/:id/summary') async accountSummary(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    return { data: await this.accounts.summary(ctx, { object: 'company', id }) };
  }

  @Get('contacts/:id/summary') async contactSummary(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    return { data: await this.accounts.summary(ctx, { object: 'person', id }) };
  }

  @Get('households/:id/members') async household(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    return { data: await this.accounts.householdMembers(ctx, id) };
  }

  @Post('tags/apply') @HttpCode(200) async applyTags(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.accounts.applyTags(ctx, body) };
  }

  // ---- opportunities
  @Get('opportunities/:id/relationship-map') async oppMap(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    return { data: await this.accounts.relationshipMap(ctx, { object: 'opportunity', id }) };
  }

  @Get('opportunities/:id/guidance') async guidance(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    return { data: await this.accounts.guidance(ctx, id) };
  }

  @Put('opportunities/:id/guidance/:itemId') async tick(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return { data: await this.accounts.tickChecklist(ctx, id, itemId, parse(Tick, body).done) };
  }

  @Get('opportunities/:id/splits') async splits(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    return { data: await this.accounts.splits(ctx, id) };
  }

  @Put('opportunities/:id/splits') async putSplits(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string, @Body() body: unknown) {
    await this.accounts.replaceSplits(ctx, id, body);
    return { data: await this.accounts.splits(ctx, id) };
  }
}
