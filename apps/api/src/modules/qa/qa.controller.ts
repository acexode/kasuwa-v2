import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { QaSettingsService } from './qa-settings.service';
import { QaService } from './qa.service';
import { REVIEW_TABS, QaReviewService } from './review.service';
import { TranscriptCheckService } from './transcript-check.service';

const uuid = z.string().uuid();
const answers = z.record(z.string(), z.union([z.boolean(), z.number(), z.null()]));
const scorecard = z.object({ name: z.string().min(1).max(120), sections: z.unknown(), passMark: z.number().min(0).max(100).optional(), programmeId: uuid.nullable().optional() });
const criteria = z.object({ campaign: z.string().optional(), direction: z.enum(['INBOUND', 'OUTBOUND']).optional(), minDurationSeconds: z.number().int().min(0).optional(), dispositionCode: z.string().optional(), sinceHours: z.number().int().min(1).max(720).optional() });

@ApiTags('qa')
@Controller('qa')
export class QaController {
  constructor(private readonly svc: QaService, private readonly review: QaReviewService, private readonly checks: TranscriptCheckService, private readonly qaSettings: QaSettingsService) {}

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

  /** The QA review queue (tabs: to_review, reviewed, all), flagged calls first. */
  @Get('review-queue')
  @TenantRoute()
  async reviewQueue(@Ctx() ctx: RequestContext, @Query('tab') tab = 'to_review', @Query('q') q?: string) {
    return { data: await this.review.queue(ctx, { tab: parse(z.enum(REVIEW_TABS), tab, 'tab'), q: q?.trim().slice(0, 80) || undefined }) };
  }

  /** Starts an evaluation for a flagged call that has none yet ("Not scored" in the queue). */
  @Post('calls/:callId/start-review')
  @TenantRoute()
  @HttpCode(200)
  async startReview(@Ctx() ctx: RequestContext, @Param('callId', ParseUUIDPipe) callId: string) {
    return { data: await this.review.startReview(ctx, callId) };
  }

  /** A supervisor flags a call for QA; it shows in the queue as Not scored with the reason. */
  @Post('calls/:callId/request-review')
  @TenantRoute()
  @HttpCode(200)
  async requestReview(@Ctx() ctx: RequestContext, @Param('callId', ParseUUIDPipe) callId: string, @Body() body: unknown) {
    return { data: await this.review.requestReview(ctx, callId, parse(z.object({ note: z.string().trim().max(500).optional() }), body ?? {}).note) };
  }

  @Get('settings')
  @TenantRoute()
  async settings(@Ctx() ctx: RequestContext) {
    return { data: await this.qaSettings.get(ctx) };
  }

  @Put('settings')
  @TenantRoute()
  async putSettings(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.qaSettings.put(ctx, body) };
  }

  /** Runs the transcript compliance check over recent calls that have not been checked (default 30 days). */
  @Post('transcript-checks/backfill')
  @TenantRoute()
  @HttpCode(200)
  async backfillChecks(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(z.object({ days: z.number().int().min(1).max(90).optional(), force: z.boolean().optional(), limit: z.number().int().min(1).max(1000).optional() }), body ?? {});
    return { data: await this.checks.backfill(ctx, b) };
  }

  @Get('evaluations/:id/review')
  @TenantRoute()
  async evaluationReview(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.review.review(ctx, id) };
  }

  @Post('evaluations/:id/coaching-notes')
  @TenantRoute()
  async coachingNote(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.review.addCoachingNote(ctx, id, parse(z.object({ atMs: z.number().int().min(0).max(86_400_000), body: z.string().trim().min(1).max(2000), shared: z.boolean().default(false) }), body)) };
  }

  @Post('evaluations/:id/compliance-risk')
  @TenantRoute()
  @HttpCode(200)
  async complianceRisk(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.review.raiseRisk(ctx, id, parse(z.object({ note: z.string().max(2000).optional() }), body ?? {}).note) };
  }

  @Get('evaluations/:id')
  @TenantRoute()
  async evaluation(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.getEvaluation(ctx, id) };
  }

  @Patch('evaluations/:id')
  @TenantRoute()
  async updateEvaluation(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.updateEvaluation(ctx, id, parse(z.object({ answers: answers.optional(), feedback: z.string().max(5000).nullable().optional(), coachingNotes: z.string().max(5000).nullable().optional(), notes: z.record(z.string().max(40), z.string().max(500)).optional() }), body)) };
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
