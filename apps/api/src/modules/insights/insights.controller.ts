import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { FilterSchema, PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { badRequest, parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { requireFlag } from './access';
import { AnomalyService } from './anomaly.service';
import { NlQueryService } from './nl-query.service';
import { QualityService } from './quality.service';
import { ScoringService } from './scoring.service';
import { WarehouseService } from './warehouse.service';

const Obj = z.string().min(1).max(60).regex(/^[A-Za-z][A-Za-z0-9]*$/);
const Admin = PermissionFlag.REVENUE_ADMIN;

@ApiTags('insights')
@Controller()
@TenantRoute()
export class InsightsController {
  constructor(
    private readonly scoring: ScoringService,
    private readonly anomalies: AnomalyService,
    private readonly nl: NlQueryService,
    private readonly quality: QualityService,
    private readonly warehouse: WarehouseService,
  ) {}

  // ---- scoring ----
  @Get('scoring/config/:object')
  async config(@Ctx() ctx: RequestContext, @Param('object') object: string) {
    return { data: await this.scoring.getConfig(ctx, parse(Obj, object, 'Object')) };
  }

  @Put('scoring/config/:object')
  async setConfig(@Ctx() ctx: RequestContext, @Param('object') object: string, @Body() body: unknown) {
    requireFlag(ctx, Admin);
    const b = parse(z.object({ weights: z.record(z.string(), z.number().min(0).max(100)), gradeThresholds: z.object({ A: z.number(), B: z.number(), C: z.number() }).optional() }), body, 'Scoring config');
    await this.scoring.setConfig(ctx, parse(Obj, object, 'Object'), b.weights, b.gradeThresholds);
    return { data: await this.scoring.getConfig(ctx, object) };
  }

  @Post('scoring/:object/rescore')
  @HttpCode(200)
  async rescore(@Ctx() ctx: RequestContext, @Param('object') object: string) {
    requireFlag(ctx, Admin);
    return { data: await this.scoring.rescoreAll(ctx, parse(Obj, object, 'Object')) };
  }

  @Get('scoring/:object/top')
  async top(@Ctx() ctx: RequestContext, @Param('object') object: string, @Query('limit') limit?: string) {
    return { data: await this.scoring.top(ctx, parse(Obj, object, 'Object'), Math.min(Number(limit) || 20, 100)) };
  }

  @Post('records/:object/:id/score')
  @HttpCode(200)
  async compute(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id', ParseUUIDPipe) id: string, @Query('explain') explain?: string) {
    return { data: await this.scoring.compute(ctx, parse(Obj, object, 'Object'), id, { explain: explain !== 'false' }) };
  }

  @Get('records/:object/:id/score')
  async score(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.scoring.get(ctx, parse(Obj, object, 'Object'), id) };
  }

  @Get('records/:object/:id/suggestions')
  async suggestions(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.scoring.suggestions(ctx, parse(Obj, object, 'Object'), id) };
  }

  // ---- anomalies ----
  @Get('anomalies')
  async listAnomalies(@Ctx() ctx: RequestContext, @Query('all') all?: string) {
    requireFlag(ctx, Admin);
    return { data: await this.anomalies.list(ctx, { includeAcknowledged: all === 'true' }) };
  }

  @Post('anomalies/scan')
  @HttpCode(200)
  async scan(@Ctx() ctx: RequestContext) {
    requireFlag(ctx, Admin);
    return { data: await this.anomalies.scan(ctx) };
  }

  @Post('anomalies/:id/acknowledge')
  @HttpCode(200)
  async ack(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    requireFlag(ctx, Admin);
    await this.anomalies.acknowledge(ctx, id);
    return { data: { ok: true } };
  }

  // ---- natural-language questions ----
  @Post('insights/translate')
  @HttpCode(200)
  async translate(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.nl.translate(ctx, parse(z.object({ question: z.string() }), body, 'Question').question) };
  }

  @Post('insights/ask')
  @HttpCode(200)
  async ask(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.nl.ask(ctx, parse(z.object({ question: z.string() }), body, 'Question').question) };
  }

  // ---- data quality ----
  @Get('data-quality/objects/:object')
  async qualityObject(@Ctx() ctx: RequestContext, @Param('object') object: string) {
    return { data: await this.quality.forObject(ctx, parse(Obj, object, 'Object')) };
  }

  @Get('data-quality/records/:object/:id')
  async qualityRecord(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.quality.forRecord(ctx, parse(Obj, object, 'Object'), id) };
  }

  @Get('data-quality/stale/:object')
  async stale(@Ctx() ctx: RequestContext, @Param('object') object: string, @Query('days') days?: string, @Query('limit') limit?: string) {
    return { data: await this.quality.stale(ctx, parse(Obj, object, 'Object'), days ? Number(days) : 180, limit ? Number(limit) : 100) };
  }

  @Post('data-quality/transfer')
  @HttpCode(200)
  async transfer(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    requireFlag(ctx, Admin);
    const b = parse(z.object({
      object: Obj, filter: FilterSchema.optional(), fromOwnerId: z.string().uuid().nullable().optional(), toOwnerId: z.string().uuid(),
      ownerField: z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/).optional(), dryRun: z.boolean().optional(),
    }), body, 'Transfer');
    return { data: await this.quality.transfer(ctx, b) };
  }

  @Get('data-quality/transfers')
  async transfers(@Ctx() ctx: RequestContext) {
    requireFlag(ctx, Admin);
    return { data: await this.quality.history(ctx) };
  }

  // ---- warehouse sync ----
  @Get('warehouse-syncs')
  async syncs(@Ctx() ctx: RequestContext) {
    requireFlag(ctx, Admin);
    return { data: await this.warehouse.list(ctx) };
  }

  @Post('warehouse-syncs')
  async createSync(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    requireFlag(ctx, Admin);
    const b = parse(z.object({
      name: z.string().trim().min(1).max(120), driver: z.enum(['postgres', 'bigquery', 'snowflake']), config: z.record(z.string(), z.unknown()),
      targetSchema: z.string().min(1).max(60).optional(), objects: z.array(Obj).min(1).max(30), intervalMinutes: z.number().int().min(5).max(10080).optional(),
    }), body, 'Sync');
    try {
      return { data: await this.warehouse.create(ctx, b) };
    } catch (e) {
      if (e instanceof z.ZodError) throw badRequest('Invalid connection settings', e.issues.map((i) => ({ field: `config.${i.path.join('.')}`, message: i.message })));
      throw e;
    }
  }

  @Post('warehouse-syncs/:id/run')
  @HttpCode(200)
  async runSync(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    requireFlag(ctx, Admin);
    return { data: await this.warehouse.run(ctx, id) };
  }

  @Get('warehouse-syncs/:id/runs')
  async syncRuns(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    requireFlag(ctx, Admin);
    return { data: await this.warehouse.runs(ctx, id) };
  }

  @Post('warehouse-syncs/:id/active')
  @HttpCode(200)
  async setActive(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireFlag(ctx, Admin);
    await this.warehouse.setActive(ctx, id, parse(z.object({ isActive: z.boolean() }), body, 'Sync').isActive);
    return { data: { ok: true } };
  }

  @Delete('warehouse-syncs/:id')
  @HttpCode(204)
  async removeSync(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    requireFlag(ctx, Admin);
    await this.warehouse.remove(ctx, id);
  }
}
