import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { QaService } from './qa.service';

const uuid = z.string().uuid();
const answers = z.record(z.string(), z.union([z.boolean(), z.number(), z.null()]));
const scorecard = z.object({ name: z.string().min(1).max(120), sections: z.unknown(), passMark: z.number().min(0).max(100).optional(), programmeId: uuid.nullable().optional() });
const criteria = z.object({ campaign: z.string().optional(), direction: z.enum(['INBOUND', 'OUTBOUND']).optional(), minDurationSeconds: z.number().int().min(0).optional(), dispositionCode: z.string().optional(), sinceHours: z.number().int().min(1).max(720).optional() });

@ApiTags('qa')
@Controller('qa')
export class QaController {
  constructor(private readonly svc: QaService) {}

  @Get('scorecards')
  @TenantRoute()
  async scorecards(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.listScorecards(ctx) };
  }

  @Post('scorecards')
  @TenantRoute()
  async createScorecard(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.createScorecard(ctx, parse(scorecard, body)) };
  }

  @Patch('scorecards/:id')
  @TenantRoute()
  async updateScorecard(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.updateScorecard(ctx, id, parse(scorecard.omit({ programmeId: true }).partial().extend({ active: z.boolean().optional() }), body)) };
  }

  @Delete('scorecards/:id')
  @TenantRoute()
  @HttpCode(204)
  async deleteScorecard(@Ctx() ctx: RequestContext, @Param('id') id: string): Promise<void> {
    await this.svc.deleteScorecard(ctx, id);
  }

  @Get('evaluations')
  @TenantRoute()
  async evaluations(@Ctx() ctx: RequestContext, @Query('status') status?: string, @Query('agentId') agentId?: string, @Query('callId') callId?: string, @Query('mine') mine?: string) {
    return { data: await this.svc.listEvaluations(ctx, { status, agentId, callId, mine: mine === 'true' }) };
  }

  @Post('evaluations')
  @TenantRoute()
  async createEvaluation(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.createEvaluation(ctx, parse(z.object({ callId: uuid, scorecardId: uuid, evaluatorId: uuid.nullable().optional() }), body)) };
  }

  @Post('evaluations/ai-score')
  @TenantRoute()
  async aiScore(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.aiScore(ctx, parse(z.object({ callId: uuid, scorecardId: uuid }), body)) };
  }

  @Get('evaluations/:id')
  @TenantRoute()
  async evaluation(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.getEvaluation(ctx, id) };
  }

  @Patch('evaluations/:id')
  @TenantRoute()
  async updateEvaluation(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.updateEvaluation(ctx, id, parse(z.object({ answers: answers.optional(), feedback: z.string().max(5000).nullable().optional(), coachingNotes: z.string().max(5000).nullable().optional() }), body)) };
  }

  @Post('evaluations/:id/submit')
  @TenantRoute()
  @HttpCode(200)
  async submit(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.submitEvaluation(ctx, id) };
  }

  @Post('evaluations/:id/dispute')
  @TenantRoute()
  async dispute(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.dispute(ctx, id, parse(z.object({ reason: z.string().min(3).max(2000) }), body).reason) };
  }

  @Get('disputes')
  @TenantRoute()
  async disputes(@Ctx() ctx: RequestContext, @Query('status') status?: string) {
    return { data: await this.svc.listDisputes(ctx, status) };
  }

  @Post('disputes/:id/resolve')
  @TenantRoute()
  @HttpCode(200)
  async resolve(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.resolveDispute(ctx, id, parse(z.object({ decision: z.enum(['uphold', 'reject']), note: z.string().min(1).max(2000), adjustedScore: z.number().min(0).max(100).optional() }), body)) };
  }

  @Get('sampling-rules')
  @TenantRoute()
  async rules(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.listRules(ctx) };
  }

  @Post('sampling-rules')
  @TenantRoute()
  async createRule(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.createRule(ctx, parse(z.object({ name: z.string().min(1), scorecardId: uuid, criteria: criteria.optional(), percent: z.number().min(0).max(100), perAgentMax: z.number().int().min(1).nullable().optional(), evaluatorId: uuid.nullable().optional(), programmeId: uuid.nullable().optional() }), body)) };
  }

  @Delete('sampling-rules/:id')
  @TenantRoute()
  @HttpCode(204)
  async deleteRule(@Ctx() ctx: RequestContext, @Param('id') id: string): Promise<void> {
    await this.svc.deleteRule(ctx, id);
  }

  @Post('sampling-rules/:id/run')
  @TenantRoute()
  @HttpCode(200)
  async runRule(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.runRule(ctx, id, parse(z.object({ seed: z.number().int().optional() }), body ?? {}).seed) };
  }

  @Post('calibrations')
  @TenantRoute()
  async createCalibration(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.createCalibration(ctx, parse(z.object({ name: z.string().min(1), scorecardId: uuid, callId: uuid, evaluatorIds: z.array(uuid).min(2).max(20) }), body)) };
  }

  @Get('calibrations/:id')
  @TenantRoute()
  async calibration(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.calibration(ctx, id) };
  }

  @Post('calibrations/:id/close')
  @TenantRoute()
  @HttpCode(200)
  async closeCalibration(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.closeCalibration(ctx, id) };
  }
}
