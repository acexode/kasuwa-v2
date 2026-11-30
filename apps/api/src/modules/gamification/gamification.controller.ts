import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { badRequest, parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { requireFlag } from '../insights/access';
import { METRICS, PERIODS } from './gamification.logic';
import { BOARD_PERIODS } from './call-centre-board.logic';
import { CallCentreBoardService } from './call-centre-board.service';
import { GamificationService } from './gamification.service';

const Metric = z.enum(METRICS);
const Date10 = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

@ApiTags('gamification')
@Controller()
@TenantRoute()
export class GamificationController {
  constructor(private readonly svc: GamificationService, private readonly board: CallCentreBoardService) {}

  /** The call centre leaderboard: agents ranked on QA, CSAT, calls against target and adherence. */
  @Get('call-centre/leaderboard')
  async callCentreBoard(@Ctx() ctx: RequestContext, @Query('period') period = 'month', @Query('team') team?: string, @Query('all') all?: string) {
    return { data: await this.board.leaderboard(ctx, { period: parse(z.enum(BOARD_PERIODS), period, 'period'), team: team?.slice(0, 120) || undefined, all: all === 'true' }) };
  }

  @Get('call-centre/scoring')
  async scoring(@Ctx() ctx: RequestContext) {
    return { data: await this.board.scoring(ctx) };
  }

  @Put('call-centre/scoring')
  async setScoring(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const w = z.object({ qa: z.number().int(), csat: z.number().int(), calls: z.number().int(), adherence: z.number().int() });
    return { data: await this.board.setScoring(ctx, parse(z.object({ weights: w, callsPerDay: z.number().int().min(1).max(1000) }), body)) };
  }

  @Get('gamification/leaderboard')
  async leaderboard(@Ctx() ctx: RequestContext, @Query('metric') metric = 'won_amount', @Query('period') period = 'month', @Query('limit') limit?: string) {
    return { data: await this.svc.leaderboard(ctx, parse(Metric, metric, 'metric'), parse(z.enum(PERIODS), period, 'period'), Math.min(Number(limit) || 20, 100)) };
  }

  /** The sales board shown beside the call centre board: won value, deals, quota attainment, ranks and badges. */
  @Get('gamification/sales-board')
  async salesBoard(@Ctx() ctx: RequestContext, @Query('period') period = 'month') {
    return { data: await this.svc.salesBoard(ctx, parse(z.enum(BOARD_PERIODS), period, 'period')) };
  }

  @Get('gamification/tv')
  async tv(@Ctx() ctx: RequestContext, @Query('metric') metric = 'won_amount', @Query('period') period = 'month') {
    return { data: await this.svc.tv(ctx, parse(Metric, metric, 'metric'), parse(z.enum(PERIODS), period, 'period')) };
  }

  @Get('gamification/targets')
  async targets(@Ctx() ctx: RequestContext, @Query('memberId') memberId?: string) {
    return { data: await this.svc.listTargets(ctx, memberId ? parse(z.string().uuid(), memberId, 'memberId') : undefined) };
  }

  @Post('gamification/targets')
  async createTarget(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    const b = parse(z.object({ memberId: z.string().uuid().nullable().optional(), metric: Metric, targetValue: z.number().positive(), startsOn: Date10, endsOn: Date10 }), body, 'Target');
    return { data: await this.svc.createTarget(ctx, b) };
  }

  @Delete('gamification/targets/:id')
  @HttpCode(204)
  async removeTarget(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    await this.svc.removeTarget(ctx, id);
  }

  @Get('gamification/me')
  async me(@Ctx() ctx: RequestContext) {
    if (!ctx.memberId) throw badRequest('Only members have a gamification profile');
    return { data: { progress: await this.svc.progress(ctx, ctx.memberId), badges: await this.svc.badgesOf(ctx, ctx.memberId) } };
  }

  @Post('gamification/badges/evaluate')
  @HttpCode(200)
  async evaluate(@Ctx() ctx: RequestContext) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    return { data: await this.svc.evaluateBadges(ctx.tenantId) };
  }

  @Post('contests/:id/start')
  @HttpCode(200)
  async start(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    await this.svc.startContest(ctx, id);
    return { data: { ok: true } };
  }

  @Get('contests/:id/standings')
  async standings(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.svc.standings(ctx, id) };
  }

  @Post('contests/finalize-due')
  @HttpCode(200)
  async finalize(@Ctx() ctx: RequestContext) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    return { data: { finalized: await this.svc.finalizeDue(ctx.tenantId) } };
  }
}
