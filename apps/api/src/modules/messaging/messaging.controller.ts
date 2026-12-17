import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseFilters } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { notFound, parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { MailErrorFilter } from '../mail-common/error-filter';
import { BlocklistService } from './blocklist.service';
import { ComposerService } from './composer.service';
import { MessagesService } from './messages.service';
import { SendingPolicyService } from './sending-policy.service';
import { SendingDomainsService } from './sending-domains/sending-domains.service';
import { SharedInboxService } from './shared-inbox.service';
import { TemplatesService } from './templates.service';
import { TrackingService } from './tracking.service';
import { DbService } from '../../core/db/db.service';

const emails = z.array(z.string().email());
const composeSchema = z.object({
  accountId: z.string().uuid(), from: z.string().email().optional(), to: emails.min(1), cc: emails.optional(), bcc: emails.optional(), replyTo: z.string().email().optional(),
  subject: z.string(), html: z.string(), text: z.string().optional(), replyToMessageId: z.string().uuid().optional(),
  attachments: z.array(z.object({ filename: z.string().optional(), contentType: z.string().optional(), contentBase64: z.string().optional(), fileId: z.string().uuid().optional(), cid: z.string().optional() })).optional(),
  trackOpens: z.boolean().optional(), trackClicks: z.boolean().optional(), mergeContext: z.record(z.string(), z.unknown()).optional(),
  links: z.array(z.object({ object: z.string(), recordId: z.string().uuid() })).optional(), scheduleAt: z.string().datetime().optional(),
});

@ApiTags('messaging')
@Controller()
@UseFilters(MailErrorFilter)
export class MessagingController {
  constructor(
    private readonly messages: MessagesService,
    private readonly composer: ComposerService,
    private readonly templates: TemplatesService,
    private readonly blocklist: BlocklistService,
    private readonly shared: SharedInboxService,
    private readonly domains: SendingDomainsService,
    private readonly tracking: TrackingService,
    private readonly db: DbService,
    private readonly permissions: PermissionService,
    private readonly sending: SendingPolicyService,
  ) {}

  // Reading -------------------------------------------------------------------
  @Get('records/:object/:id/messages')
  @TenantRoute()
  async forRecord(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string, @Query('limit') limit?: string) {
    return { data: await this.messages.forRecord(ctx, object, id, Math.min(Number(limit) || 50, 200)) };
  }

  @Get('message-threads/:id')
  @TenantRoute()
  async thread(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    const data = await this.messages.thread(ctx, id);
    if (!data.length) throw notFound('Thread not found');
    return { data };
  }

  @Patch('messages/:id/state')
  @TenantRoute()
  async state(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const s = parse(z.object({ isRead: z.boolean().optional(), isArchived: z.boolean().optional() }), body);
    return { data: { updated: await this.messages.setState(ctx, id, s) } };
  }

  @Get('messages/:id/tracking')
  @TenantRoute()
  async stats(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.db.withTenantTx(ctx, (tx) => this.tracking.stats(tx, ctx.tenantId, id)) };
  }

  // Composer ------------------------------------------------------------------
  @Post('messages/send')
  @TenantRoute()
  async send(@Ctx() ctx: RequestContext, @Body() body: unknown, @Query('draftId') draftId?: string) {
    return { data: await this.composer.send(ctx, parse(composeSchema, body), draftId) };
  }

  @Get('email-drafts')
  @TenantRoute()
  async drafts(@Ctx() ctx: RequestContext) {
    return { data: await this.composer.listDrafts(ctx) };
  }

  @Post('email-drafts')
  @TenantRoute()
  async saveDraft(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.composer.saveDraft(ctx, parse(composeSchema.partial({ to: true, subject: true, html: true }).required({ accountId: true }), body) as never) };
  }

  @Put('email-drafts/:id')
  @TenantRoute()
  async updateDraft(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.composer.saveDraft(ctx, parse(composeSchema.partial({ to: true, subject: true, html: true }).required({ accountId: true }), body) as never, id) };
  }

  @Delete('email-drafts/:id')
  @TenantRoute()
  async deleteDraft(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.composer.deleteDraft(ctx, id);
    return { data: { id } };
  }

  // Templates and snippets ------------------------------------------------------
  @Get('email-templates')
  @TenantRoute()
  async tpls(@Ctx() ctx: RequestContext) {
    return { data: await this.templates.listTemplates(ctx) };
  }

  @Post('email-templates')
  @TenantRoute()
  async createTpl(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const input = parse(z.object({ name: z.string().min(1), subject: z.string().default(''), bodyHtml: z.string().default(''), shared: z.boolean().optional() }), body);
    // A workspace-wide template reaches every member, so it takes the workspace-admin flag.
    if (input.shared) this.permissions.assertFlag(ctx, PermissionFlag.WORKSPACE);
    return { data: await this.templates.createTemplate(ctx, input) };
  }

  @Patch('email-templates/:id')
  @TenantRoute()
  async updateTpl(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    await this.templates.updateTemplate(ctx, id, parse(z.object({ name: z.string(), subject: z.string(), bodyHtml: z.string() }).partial(), body));
    return { data: { id } };
  }

  @Delete('email-templates/:id')
  @TenantRoute()
  async deleteTpl(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.templates.deleteTemplate(ctx, id);
    return { data: { id } };
  }

  @Post('email-templates/:id/render')
  @TenantRoute()
  async renderTpl(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.templates.render(ctx, id, parse(z.object({ mergeContext: z.record(z.string(), z.unknown()) }), body).mergeContext) };
  }

  @Get('email-snippets')
  @TenantRoute()
  async snippets(@Ctx() ctx: RequestContext) {
    return { data: await this.templates.listSnippets(ctx) };
  }

  @Post('email-snippets')
  @TenantRoute()
  async createSnippet(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const input = parse(z.object({ shortcut: z.string().min(1), bodyHtml: z.string().min(1), shared: z.boolean().optional() }), body);
    if (input.shared) this.permissions.assertFlag(ctx, PermissionFlag.WORKSPACE);
    return { data: await this.templates.createSnippet(ctx, input) };
  }

  // Blocklist -------------------------------------------------------------------
  @Get('email-blocklist')
  @TenantRoute()
  async blocklistList(@Ctx() ctx: RequestContext) {
    return { data: await this.blocklist.list(ctx) };
  }

  @Post('email-blocklist')
  @TenantRoute()
  async blocklistAdd(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(z.object({ value: z.string().min(3), scope: z.enum(['member', 'tenant']).default('member') }), body);
    if (b.scope === 'tenant') this.permissions.assertFlag(ctx, PermissionFlag.CONNECTED_ACCOUNTS);
    return { data: await this.blocklist.add(ctx, b) };
  }

  @Delete('email-blocklist/:id')
  @TenantRoute()
  async blocklistRemove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    if (!(await this.blocklist.remove(ctx, id))) throw notFound('Entry not found');
    return { data: { id } };
  }

  // Shared inboxes ----------------------------------------------------------------
  @Post('shared-inboxes')
  @TenantRoute()
  async createShared(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.CONNECTED_ACCOUNTS);
    return { data: await this.shared.create(ctx, parse(z.object({ teamAddress: z.string().email(), name: z.string().optional() }), body)) };
  }

  /** Readable by every member (like the inbox messages); the forwarding address only goes to members who may create inboxes. */
  @Get('shared-inboxes')
  @TenantRoute()
  async listShared(@Ctx() ctx: RequestContext) {
    return { data: await this.shared.list(ctx, this.permissions.hasFlag(ctx, PermissionFlag.CONNECTED_ACCOUNTS)) };
  }

  @Get('shared-inboxes/:channelId/messages')
  @TenantRoute()
  async inbox(@Ctx() ctx: RequestContext, @Param('channelId') channelId: string) {
    return { data: await this.messages.channelInbox(ctx, channelId) };
  }

  // Sending settings -----------------------------------------------------------------
  @Get('email/sending-settings')
  @TenantRoute()
  async sendingSettings(@Ctx() ctx: RequestContext) {
    this.permissions.assertFlag(ctx, PermissionFlag.WORKSPACE);
    return { data: await this.sending.get(ctx) };
  }

  @Put('email/sending-settings')
  @TenantRoute()
  async saveSendingSettings(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.WORKSPACE);
    return { data: await this.sending.put(ctx, body) };
  }

  // Sending domains -----------------------------------------------------------------
  @Get('sending-domains')
  @TenantRoute()
  async domainList(@Ctx() ctx: RequestContext) {
    return { data: await this.domains.list(ctx) };
  }

  @Post('sending-domains')
  @TenantRoute()
  async domainCreate(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.WORKSPACE);
    const b = parse(z.object({ domain: z.string().min(3), driver: z.enum(['log', 'ses', 'resend']).optional() }), body);
    return { data: await this.domains.create(ctx, b.domain, b.driver) };
  }

  @Post('sending-domains/:id/verify')
  @TenantRoute()
  async domainVerify(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.domains.verify(ctx, id) };
  }

  @Delete('sending-domains/:id')
  @TenantRoute()
  async domainRemove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    this.permissions.assertFlag(ctx, PermissionFlag.WORKSPACE);
    await this.domains.remove(ctx, id);
    return { data: { id } };
  }
}
