import { Body, Controller, Delete, Get, Param, Patch, Post, UseFilters } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { notFound, parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { MailErrorFilter } from '../mail-common/error-filter';
import { CampaignsService } from './campaigns.service';

const eventAudience = z.object({ eventId: z.string().uuid(), status: z.enum(['registered', 'confirmed', 'checked_in', 'no_show']) });
const campaignBase = z.object({
  name: z.string().min(1), subject: z.string().min(1), bodyHtml: z.string().optional(), design: z.unknown().optional(), fromEmail: z.string().email().optional(), fromName: z.string().optional(), replyTo: z.string().email().optional(),
  listId: z.string().uuid().nullable().optional(), segmentId: z.string().uuid().nullable().optional(), eventAudience: eventAudience.nullable().optional(),
  topicId: z.string().uuid().optional(), throttlePerMinute: z.number().int().min(1).max(100000).optional(),
  preheader: z.string().max(200).nullable().optional(), plainText: z.string().max(200_000).nullable().optional(), utm: z.unknown().optional(),
});
const hasContent = (v: { bodyHtml?: string; design?: unknown }) => !!v.bodyHtml?.trim() || (v.design !== undefined && v.design !== null);
const campaign = campaignBase.refine(hasContent, { message: 'Write the email', path: ['bodyHtml'] });
const previewInput = z.object({ subject: z.string().max(998).optional(), bodyHtml: z.string().optional(), design: z.unknown().optional(), preheader: z.string().max(200).nullable().optional(), plainText: z.string().max(200_000).nullable().optional(), utm: z.unknown().optional(), name: z.string().optional(), personId: z.string().uuid().nullable().optional(), showAllBlocks: z.boolean().optional() });

@ApiTags('campaigns')
@Controller('campaigns')
@UseFilters(MailErrorFilter)
export class CampaignsController {
  constructor(private readonly svc: CampaignsService) {}

  @Get()
  @TenantRoute()
  async list(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.list(ctx) };
  }

  @Post()
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.create(ctx, parse(campaign, body)) };
  }

  @Get('lists')
  @TenantRoute()
  async lists(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.listLists(ctx) };
  }

  @Post('lists')
  @TenantRoute()
  async createList(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.createList(ctx, parse(z.object({ name: z.string().min(1) }), body).name) };
  }

  @Post('lists/:id/members')
  @TenantRoute()
  async addMembers(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ members: z.array(z.object({ email: z.string(), mergeData: z.record(z.string(), z.unknown()).optional(), personId: z.string().uuid().optional() })).optional(), personIds: z.array(z.string().uuid()).optional() }), body);
    const a = b.members ? await this.svc.addMembers(ctx, id, b.members) : { added: 0, invalid: [] as string[] };
    const p = b.personIds ? await this.svc.addPeople(ctx, id, b.personIds) : { added: 0, skippedNoEmail: 0 };
    return { data: { added: a.added + p.added, invalid: a.invalid, skippedNoEmail: p.skippedNoEmail } };
  }

  @Get('topics')
  @TenantRoute()
  async topics(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.listTopics(ctx) };
  }

  @Post('topics')
  @TenantRoute()
  async createTopic(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().min(1), description: z.string().optional(), alwaysSent: z.boolean().optional() }), body);
    return { data: await this.svc.createTopic(ctx, b.name, b.description, b.alwaysSent) };
  }

  @Delete('topics/:id')
  @TenantRoute()
  async deleteTopic(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.svc.deleteTopic(ctx, id);
    return { data: { id } };
  }

  @Patch('topics/:id')
  @TenantRoute()
  async updateTopic(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().min(1).optional(), description: z.string().nullable().optional(), alwaysSent: z.boolean().optional() }), body);
    return { data: await this.svc.updateTopic(ctx, id, b) };
  }

  @Get('sending-health')
  @TenantRoute()
  async sendingHealth(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.sendingHealth(ctx) };
  }

  @Post('suppressions')
  @TenantRoute()
  async addSuppression(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(z.object({ email: z.string().email() }), body);
    await this.svc.addSuppression(ctx, b.email);
    return { data: { email: b.email.trim().toLowerCase() } };
  }

  @Get('topic-unsubscribes')
  @TenantRoute()
  async topicUnsubscribes(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.listTopicUnsubscribes(ctx) };
  }

  @Get('suppressions')
  @TenantRoute()
  async suppressions(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.listSuppressions(ctx) };
  }

  @Delete('suppressions/:email')
  @TenantRoute()
  async removeSuppression(@Ctx() ctx: RequestContext, @Param('email') email: string) {
    await this.svc.removeSuppression(ctx, email);
    return { data: { email } };
  }

  @Get(':id')
  @TenantRoute()
  async get(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    const c = await this.svc.get(ctx, id);
    if (!c) throw notFound('Campaign not found');
    return { data: { ...c, stats: await this.svc.stats(ctx, id) } };
  }

  @Patch(':id')
  @TenantRoute()
  async update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    await this.svc.update(ctx, id, parse(campaignBase.partial(), body));
    return { data: { id } };
  }

  @Post(':id/schedule')
  @TenantRoute()
  async schedule(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const at = parse(z.object({ at: z.string().datetime().optional() }), body ?? {}).at;
    return { data: await this.svc.schedule(ctx, id, at ? new Date(at) : undefined) };
  }

  @Post('preview')
  @TenantRoute()
  async preview(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.preview(ctx, parse(previewInput, body)) };
  }

  @Post('test-send')
  @TenantRoute()
  async testSend(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(previewInput.extend({ subject: z.string().min(1), fromEmail: z.string().email().optional(), fromName: z.string().optional() }), body);
    return { data: await this.svc.testSend(ctx, b as Parameters<CampaignsService['testSend']>[1]) };
  }

  @Post(':id/resend-non-openers')
  @TenantRoute()
  async resend(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ subject: z.string().max(300).optional(), name: z.string().max(120).optional() }), body ?? {});
    return { data: await this.svc.resendToNonOpeners(ctx, id, b) };
  }

  @Post(':id/cancel')
  @TenantRoute()
  async cancel(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.svc.cancel(ctx, id);
    return { data: { id } };
  }

  @Get(':id/stats')
  @TenantRoute()
  async stats(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.stats(ctx, id) };
  }
}
