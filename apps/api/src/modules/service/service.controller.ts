import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PermissionFlag, type Filter } from '@kasuwa/shared';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { KnowledgeInsightsService } from '../knowledge/knowledge-insights.service';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { SurveysService } from '../surveys/surveys.service';
import { ServiceAdminService } from './admin.service';
import { QueuesService } from './queues.service';
import { SlaService } from './sla.service';
import { TicketsService } from './tickets.service';

const uuid = z.string().uuid();
const filter = z.custom<Filter>((v) => typeof v === 'object' && v !== null && !Array.isArray(v), 'Expected a filter object');
const priority = z.enum(['low', 'normal', 'high', 'urgent']);

const ticketInput = z.object({
  subject: z.string().min(1).max(300), description: z.string().max(20000).optional(), priority: priority.optional(),
  ticketType: z.enum(['question', 'incident', 'problem', 'task']).optional(), channel: z.string().optional(),
  contactId: uuid.nullable().optional(), requesterEmail: z.string().email().nullable().optional(), accountId: uuid.nullable().optional(),
  queueId: uuid.nullable().optional(), assigneeId: uuid.nullable().optional(), programmeId: uuid.nullable().optional(),
});
const milestone = z.object({
  kind: z.enum(['first_response', 'next_response', 'resolution']), minutes: z.number().int().min(1).max(525600),
  byPriority: z.object({ low: z.number().int().min(1), normal: z.number().int().min(1), high: z.number().int().min(1), urgent: z.number().int().min(1) }).partial().optional(),
  warnPct: z.number().int().min(1).max(100).optional(),
});
const policy = z.object({
  name: z.string().min(1), description: z.string().optional(), criteria: filter.optional(),
  milestones: z.array(milestone).min(1).refine((m) => new Set(m.map((x) => x.kind)).size === m.length, 'Each milestone kind can appear once'),
  businessCalendarId: uuid.nullable().optional(), pauseStatuses: z.array(z.enum(['new', 'open', 'pending', 'on_hold'])).optional(), position: z.number().int().optional(), isActive: z.boolean().optional(), programmeId: uuid.nullable().optional(),
});
const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('reassign'), queueId: uuid.optional(), memberId: uuid.optional() }).refine((a) => a.queueId || a.memberId, 'Reassign needs a queue or a member'),
  z.object({ type: z.literal('notify'), memberIds: z.array(uuid).optional(), assignee: z.boolean().optional() }),
  z.object({ type: z.literal('raise_priority') }),
]);
const escalation = z.object({ name: z.string().min(1), onEvent: z.enum(['warning', 'breach']), milestone: z.enum(['first_response', 'next_response', 'resolution']).nullable().optional(), criteria: filter.optional(), actions: z.array(action).min(1), isActive: z.boolean().optional() });
const entitlement = z.object({ companyId: uuid, planName: z.string().min(1), kind: z.enum(['cases', 'hours', 'unlimited']), total: z.number().min(0).nullable().optional(), startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), slaPolicyId: uuid.nullable().optional(), isActive: z.boolean().optional() });
const macro = z.object({ name: z.string().min(1), description: z.string().optional(), changes: z.record(z.string(), z.unknown()).optional(), replyTemplate: z.string().max(10000).nullable().optional(), replyKind: z.enum(['public', 'internal']).optional(), isActive: z.boolean().optional(), programmeId: uuid.nullable().optional() });
const rule = z.object({ name: z.string().min(1), criteria: filter.optional(), queueId: uuid, position: z.number().int().optional(), isActive: z.boolean().optional() });

@ApiTags('service')
@Controller()
export class ServiceController {
  constructor(
    private readonly tickets: TicketsService,
    private readonly queues: QueuesService,
    private readonly admin: ServiceAdminService,
    private readonly sla: SlaService,
    private readonly kb: KnowledgeService,
    private readonly kbInsights: KnowledgeInsightsService,
    private readonly surveys: SurveysService,
    private readonly perms: PermissionService,
  ) {}

  private adminOnly(ctx: RequestContext): void { this.perms.assertFlag(ctx, PermissionFlag.SERVICE_ADMIN); }

  // ---- tickets ------------------------------------------------------------------------------------------------

  @Post('tickets')
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.tickets.create(ctx, parse(ticketInput, body)) };
  }

  @Get('tickets/:id/thread')
  @TenantRoute()
  async thread(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.tickets.thread(ctx, id) };
  }

  @Post('tickets/:id/reply')
  @TenantRoute()
  async reply(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ body: z.string().min(1).max(20000), kind: z.enum(['public', 'internal']).optional(), sendEmail: z.boolean().optional(), status: z.enum(['new', 'open', 'pending', 'on_hold', 'solved', 'closed']).optional() }), body);
    return { data: await this.tickets.reply(ctx, id, b) };
  }

  @Post('tickets/:id/merge')
  @TenantRoute()
  @HttpCode(200)
  async merge(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.tickets.merge(ctx, id, parse(z.object({ intoTicketId: uuid }), body).intoTicketId) };
  }

  @Post('tickets/:id/split')
  @TenantRoute()
  async split(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.tickets.split(ctx, id, parse(z.object({ messageIds: z.array(uuid).min(1), subject: z.string().min(1).max(300).optional() }), body)) };
  }

  @Get('tickets/:id/children')
  @TenantRoute()
  async children(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.tickets.children(ctx, id) };
  }

  @Post('tickets/:id/children')
  @TenantRoute()
  async createChild(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ subject: z.string().min(1).max(300), description: z.string().optional(), priority: priority.optional(), assigneeId: uuid.nullable().optional() }), body);
    return { data: await this.tickets.createChild(ctx, id, b) };
  }

  @Post('tickets/:id/assign')
  @TenantRoute()
  @HttpCode(200)
  async assign(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.tickets.assign(ctx, id, parse(z.object({ memberId: uuid.nullable().optional(), queueId: uuid.nullable().optional(), auto: z.boolean().optional() }), body)) };
  }

  @Post('tickets/:id/macros/:macroId')
  @TenantRoute()
  @HttpCode(200)
  async applyMacro(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('macroId', ParseUUIDPipe) macroId: string) {
    return { data: await this.tickets.applyMacro(ctx, id, macroId) };
  }

  @Get('tickets/:id/sla')
  @TenantRoute()
  async slaOf(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.tickets.slaFor(ctx, id) };
  }

  @Get('tickets/:id/suggested-articles')
  @TenantRoute()
  async suggested(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    const t = await this.tickets.get(ctx, id);
    return { data: await this.kb.suggestForText(ctx, `${t.subject as string} ${(t.description as string | null) ?? ''}`.slice(0, 2000)) };
  }

  /** Articles an agent linked to this ticket; feeds the "tickets" figure on the knowledge base page. */
  @Get('tickets/:id/articles')
  @TenantRoute()
  async linkedArticles(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.kbInsights.linkedArticles(ctx, id) }; }

  @Post('tickets/:id/articles')
  @TenantRoute()
  @HttpCode(200)
  async linkArticle(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ articleId: uuid }), body);
    await this.kbInsights.link(ctx, id, b.articleId);
    return { data: { ticketId: id, articleId: b.articleId } };
  }

  @Delete('tickets/:id/articles/:articleId')
  @TenantRoute()
  async unlinkArticle(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('articleId', ParseUUIDPipe) articleId: string) {
    await this.kbInsights.unlink(ctx, id, articleId);
    return { data: { ticketId: id, articleId } };
  }

  @Get('tickets/:id/survey')
  @TenantRoute()
  async ticketSurvey(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.surveys.forTicket(ctx, id) };
  }

  @Post('tickets/:id/survey/:surveyId/send')
  @TenantRoute()
  @HttpCode(200)
  async sendSurvey(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('surveyId', ParseUUIDPipe) surveyId: string) {
    await this.tickets.get(ctx, id);
    return { data: await this.surveys.sendForTicket(ctx, surveyId, id) };
  }

  // ---- queues -------------------------------------------------------------------------------------------------

  @Get('service/queue-health')
  @TenantRoute()
  async queueHealth(@Ctx() ctx: RequestContext) { return { data: await this.queues.health(ctx) }; }

  @Get('service/assignees')
  @TenantRoute()
  async assignees(@Ctx() ctx: RequestContext) { return { data: await this.queues.assignees(ctx) }; }

  @Get('ticket-queues/:id/members')
  @TenantRoute()
  async members(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.queues.listMembers(ctx, id) }; }

  @Put('ticket-queues/:id/members')
  @TenantRoute()
  async upsertMember(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.adminOnly(ctx);
    return { data: await this.queues.upsertMember(ctx, id, parse(z.object({ memberId: uuid, skills: z.array(z.string().min(1).max(60)).max(30).optional(), isActive: z.boolean().optional() }), body)) };
  }

  @Delete('ticket-queues/:id/members/:memberId')
  @TenantRoute()
  async removeMember(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('memberId', ParseUUIDPipe) memberId: string) {
    this.adminOnly(ctx);
    await this.queues.removeMember(ctx, id, memberId);
    return { data: { id: memberId } };
  }

  @Get('ticket-routing-rules')
  @TenantRoute()
  async rules(@Ctx() ctx: RequestContext) { return { data: await this.queues.listRules(ctx) }; }

  @Post('ticket-routing-rules')
  @TenantRoute()
  async createRule(@Ctx() ctx: RequestContext, @Body() body: unknown) { this.adminOnly(ctx); return { data: await this.queues.createRule(ctx, parse(rule, body)) }; }

  @Patch('ticket-routing-rules/:id')
  @TenantRoute()
  async updateRule(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { this.adminOnly(ctx); return { data: await this.queues.updateRule(ctx, id, parse(rule.partial(), body)) }; }

  @Delete('ticket-routing-rules/:id')
  @TenantRoute()
  async deleteRule(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { this.adminOnly(ctx); await this.queues.deleteRule(ctx, id); return { data: { id } }; }

  // ---- SLA ----------------------------------------------------------------------------------------------------

  @Get('sla-policies')
  @TenantRoute()
  async policies(@Ctx() ctx: RequestContext) { return { data: await this.admin.listPolicies(ctx) }; }

  @Post('sla-policies')
  @TenantRoute()
  async createPolicy(@Ctx() ctx: RequestContext, @Body() body: unknown) { this.adminOnly(ctx); return { data: await this.admin.createPolicy(ctx, parse(policy, body)) }; }

  @Patch('sla-policies/:id')
  @TenantRoute()
  async updatePolicy(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { this.adminOnly(ctx); return { data: await this.admin.updatePolicy(ctx, id, parse(policy.partial(), body)) }; }

  @Delete('sla-policies/:id')
  @TenantRoute()
  async deletePolicy(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { this.adminOnly(ctx); await this.admin.deletePolicy(ctx, id); return { data: { id } }; }

  @Get('escalation-rules')
  @TenantRoute()
  async escalations(@Ctx() ctx: RequestContext) { return { data: await this.admin.listEscalations(ctx) }; }

  @Post('escalation-rules')
  @TenantRoute()
  async createEscalation(@Ctx() ctx: RequestContext, @Body() body: unknown) { this.adminOnly(ctx); return { data: await this.admin.createEscalation(ctx, parse(escalation, body)) }; }

  @Patch('escalation-rules/:id')
  @TenantRoute()
  async updateEscalation(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { this.adminOnly(ctx); return { data: await this.admin.updateEscalation(ctx, id, parse(escalation.partial(), body)) }; }

  @Delete('escalation-rules/:id')
  @TenantRoute()
  async deleteEscalation(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { this.adminOnly(ctx); await this.admin.deleteEscalation(ctx, id); return { data: { id } }; }

  /** Runs the warning/breach sweep now for this workspace (the worker does the same every minute). */
  @Post('service/sla/sweep')
  @TenantRoute()
  @HttpCode(200)
  async sweep(@Ctx() ctx: RequestContext) {
    this.adminOnly(ctx);
    const r = await this.sla.sweep(ctx.tenantId);
    await this.sla.flushNotifications();
    return { data: r };
  }

  // ---- entitlements -------------------------------------------------------------------------------------------

  @Get('entitlements')
  @TenantRoute()
  async entitlements(@Ctx() ctx: RequestContext, @Query('companyId') companyId?: string) {
    return { data: await this.admin.listEntitlements(ctx, companyId ? parse(uuid, companyId) : undefined) };
  }

  @Post('entitlements')
  @TenantRoute()
  async createEntitlement(@Ctx() ctx: RequestContext, @Body() body: unknown) { this.adminOnly(ctx); return { data: await this.admin.createEntitlement(ctx, parse(entitlement, body)) }; }

  @Patch('entitlements/:id')
  @TenantRoute()
  async updateEntitlement(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { this.adminOnly(ctx); return { data: await this.admin.updateEntitlement(ctx, id, parse(entitlement.omit({ companyId: true, kind: true }).partial(), body)) }; }

  @Post('entitlements/:id/consume')
  @TenantRoute()
  @HttpCode(200)
  async consume(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.admin.consume(ctx, id, parse(z.object({ amount: z.number().positive().max(100000) }), body).amount) };
  }

  @Delete('entitlements/:id')
  @TenantRoute()
  async deleteEntitlement(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { this.adminOnly(ctx); await this.admin.deleteEntitlement(ctx, id); return { data: { id } }; }

  // ---- macros -------------------------------------------------------------------------------------------------

  @Get('macros')
  @TenantRoute()
  async macros(@Ctx() ctx: RequestContext, @Query('active') active?: string) { return { data: await this.admin.listMacros(ctx, active === 'true') }; }

  @Post('macros')
  @TenantRoute()
  async createMacro(@Ctx() ctx: RequestContext, @Body() body: unknown) { this.adminOnly(ctx); return { data: await this.admin.createMacro(ctx, parse(macro, body)) }; }

  @Patch('macros/:id')
  @TenantRoute()
  async updateMacro(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { this.adminOnly(ctx); return { data: await this.admin.updateMacro(ctx, id, parse(macro.partial(), body)) }; }

  @Delete('macros/:id')
  @TenantRoute()
  async deleteMacro(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { this.adminOnly(ctx); await this.admin.deleteMacro(ctx, id); return { data: { id } }; }

  // ---- settings -----------------------------------------------------------------------------------------------

  @Get('service/settings')
  @TenantRoute()
  async settings(@Ctx() ctx: RequestContext) { return { data: await this.admin.getSettings(ctx) }; }

  @Patch('service/settings')
  @TenantRoute()
  async updateSettings(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.adminOnly(ctx);
    return { data: await this.admin.updateSettings(ctx, parse(z.object({ emailAccountId: uuid.nullable().optional(), inboundChannelIds: z.array(uuid).optional(), defaultQueueId: uuid.nullable().optional() }), body)) };
  }
}
