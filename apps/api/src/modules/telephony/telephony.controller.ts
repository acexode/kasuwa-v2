import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { badRequest, notFound, parse, ProblemException } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { CallsService } from './calls.service';
import { CallsOverviewService } from './calls-overview.service';
import { CcQueuesService } from './cc-queues.service';
import { CampaignControlService } from './campaign-control.service';
import { CcHub } from './cc-hub';
import { ConnectionsService } from './connections.service';
import { RecordingsService } from './recordings.service';
import { TranscriptsService } from './transcripts.service';
import { SIGNATURE_HEADER, verifyWebhook } from './webhook-signature';
import { PermissionService } from '../../core/permissions/permission.service';
import { WfmService } from './wfm.service';

const uuid = z.string().uuid();
const connection = z.object({
  provider: z.string().min(1), name: z.string().min(1), programmeId: uuid.nullable().optional(), config: z.record(z.string(), z.unknown()).optional(),
  active: z.boolean().optional(), isDefault: z.boolean().optional(),
  secrets: z.object({ apiToken: z.string().min(1).optional(), webhookSecret: z.string().min(16).optional() }).optional(),
});
const clickToCall = z.object({
  to: z.string().min(3), personId: uuid.optional(), leadId: uuid.optional(), ticketId: uuid.optional(), opportunityId: uuid.optional(), companyId: uuid.optional(),
  campaign: z.string().optional(), programmeId: uuid.optional(),
});

@ApiTags('telephony')
@Controller('telephony')
export class TelephonyController {
  constructor(
    private readonly connections: ConnectionsService,
    private readonly calls: CallsService,
    private readonly recordings: RecordingsService,
    private readonly campaigns: CampaignControlService,
    private readonly transcripts: TranscriptsService,
    private readonly hub: CcHub,
    private readonly wfm: WfmService,
    private readonly permissions: PermissionService,
    private readonly overview: CallsOverviewService,
    private readonly ccQueues: CcQueuesService,
  ) {}

  // ---- connections (admin) ----
  @Get('connections')
  @TenantRoute()
  async listConnections(@Ctx() ctx: RequestContext) {
    return { data: await this.connections.list(ctx) };
  }

  @Post('connections')
  @TenantRoute()
  async createConnection(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.connections.create(ctx, parse(connection, body)) };
  }

  @Patch('connections/:id')
  @TenantRoute()
  async updateConnection(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.connections.update(ctx, id, parse(connection.omit({ provider: true }).partial(), body)) };
  }

  @Post('connections/:id/rotate-secret')
  @TenantRoute()
  async rotate(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.connections.rotateSecret(ctx, id) };
  }

  @Delete('connections/:id')
  @TenantRoute()
  @HttpCode(204)
  async removeConnection(@Ctx() ctx: RequestContext, @Param('id') id: string): Promise<void> {
    await this.connections.remove(ctx, id);
  }

  // ---- softphone launcher ----
  @Get('console')
  @TenantRoute()
  async console(@Ctx() ctx: RequestContext, @Query('programmeId') programmeId?: string) {
    const c = await this.connections.resolve(ctx.tenantId, programmeId);
    return { data: { configured: !!c, url: c?.provider.consoleUrl?.(c.conn) ?? null, mode: c?.conn.config.consoleMode === 'embed' ? 'embed' : 'link' } };
  }

  // ---- calls ----
  /** The Calls screen: figures, tab counts and rows for one period. */
  @Get('calls/overview')
  @TenantRoute()
  async callsOverview(@Ctx() ctx: RequestContext, @Query() query: Record<string, string>) {
    const [data, ivr] = await Promise.all([this.overview.overview(ctx, query), this.ccQueues.getIvr(ctx)]);
    return { data: { ...data, line: { name: ivr.config.lineName, number: ivr.config.number ?? null } } };
  }

  @Get('queues')
  @TenantRoute()
  async queueOverview(@Ctx() ctx: RequestContext) {
    return { data: await this.ccQueues.overview(ctx) };
  }

  @Get('ivr')
  @TenantRoute()
  async getIvr(@Ctx() ctx: RequestContext) {
    return { data: await this.ccQueues.getIvr(ctx) };
  }

  @Put('ivr')
  @TenantRoute()
  async putIvr(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.ccQueues.putIvr(ctx, body) };
  }

  @Post('calls/click-to-call')
  @TenantRoute()
  async clickToCall(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.calls.clickToCall(ctx, parse(clickToCall, body)) };
  }

  @Post('calls/:id/hangup')
  @TenantRoute()
  @HttpCode(200)
  async hangup(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.calls.hangup(ctx, id);
    return { data: { ok: true } };
  }

  @Get('calls/:id/screen-pop')
  @TenantRoute()
  async pop(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.calls.popFor(ctx, id) };
  }

  @Get('history/:object/:id')
  @TenantRoute()
  async history(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string, @Query('limit') limit?: string) {
    return { data: await this.calls.history(ctx, object, id, limit ? Number(limit) : 25) };
  }

  // ---- transcripts ----
  @Get('calls/:id/transcript')
  @TenantRoute()
  async transcript(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.transcripts.get(ctx, id) };
  }

  @Put('calls/:id/transcript')
  @TenantRoute()
  async putTranscript(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ lines: z.array(z.object({ speaker: z.enum(['agent', 'customer']), text: z.string(), atMs: z.number().int().min(0).optional() })).max(5000) }), body);
    return { data: await this.transcripts.put(ctx, id, b.lines) };
  }

  // ---- recordings ----
  @Get('calls/:id/recording')
  @TenantRoute()
  async recording(@Ctx() ctx: RequestContext, @Param('id') id: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    const { stream, watermark } = await this.recordings.play(ctx, id, req.header('range'));
    res.status(stream.status).set({ ...stream.headers, 'cache-control': 'private, no-store', 'x-recording-watermark': encodeURIComponent(watermark) });
    if (!stream.body) {
      res.end();
      return;
    }
    const reader = stream.body.getReader();
    req.on('close', () => void reader.cancel().catch(() => undefined));
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(value);
    }
    res.end();
  }

  @Post('calls/:id/legal-hold')
  @TenantRoute()
  @HttpCode(200)
  async legalHold(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ hold: z.boolean(), reason: z.string().max(500).optional() }), body);
    return { data: await this.recordings.setLegalHold(ctx, id, b.hold, b.reason) };
  }

  @Get('recording-policies')
  @TenantRoute()
  async policies(@Ctx() ctx: RequestContext) {
    return { data: await this.recordings.listPolicies(ctx) };
  }

  @Put('recording-policies')
  @TenantRoute()
  async putPolicy(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(z.object({ programmeId: uuid.nullable().optional(), retentionDays: z.number().int().min(1).max(36500).nullable().optional(), legalHold: z.boolean().optional() }), body);
    return { data: await this.recordings.upsertPolicy(ctx, b) };
  }

  @Post('recordings/purge')
  @TenantRoute()
  @HttpCode(200)
  async purge(@Ctx() ctx: RequestContext) {
    this.permissions.assertFlag(ctx, 'TELEPHONY_ADMIN');
    return { data: { purged: await this.recordings.purgeExpired(ctx.tenantId) } };
  }

  // ---- agents, campaigns, WFM ----
  @Get('agents')
  @TenantRoute()
  async agents(@Ctx() ctx: RequestContext) {
    return { data: await this.calls.agents(ctx) };
  }

  @Put('agents/:provider/:externalAgentId')
  @TenantRoute()
  async mapAgent(@Ctx() ctx: RequestContext, @Param('provider') provider: string, @Param('externalAgentId') ext: string, @Body() body: unknown) {
    const b = parse(z.object({ memberId: uuid.nullable() }), body);
    return { data: await this.calls.mapAgent(ctx, provider, ext, b.memberId) };
  }

  @Post('campaigns/:campaign/:action')
  @TenantRoute()
  @HttpCode(200)
  async campaign(@Ctx() ctx: RequestContext, @Param('campaign') campaign: string, @Param('action') action: string) {
    if (!['start', 'pause', 'resume', 'stop'].includes(action)) throw badRequest('Unknown campaign action');
    return { data: await this.campaigns.control(ctx, campaign, action as 'start') };
  }

  @Get('adherence')
  @TenantRoute()
  async adherence(@Ctx() ctx: RequestContext) {
    return { data: await this.wfm.adherence(ctx) };
  }

  // ---- realtime (screen-pop, agent state) ----
  @Get('stream')
  @TenantRoute()
  async stream(@Ctx() ctx: RequestContext, @Req() req: Request, @Res() res: Response): Promise<void> {
    res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write(': connected\n\n');
    const remove = await this.hub.add({ ctx, res, topics: new Set(['screen-pop', 'agent.state', 'call.updated']) });
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 20_000);
    const limit = setTimeout(() => res.end(), 15 * 60 * 1000);
    req.on('close', () => {
      clearInterval(heartbeat);
      clearTimeout(limit);
      remove();
    });
  }
}

/** Unauthenticated: the telephony platform (or its relay) posts events here, signed with the connection's shared secret. */
@ApiExcludeController()
@Controller('telephony/webhooks')
export class TelephonyWebhookController {
  constructor(private readonly connections: ConnectionsService, private readonly calls: CallsService) {}

  @Post(':tenantId/:connectionId')
  @HttpCode(200)
  async receive(@Param('tenantId') tenantId: string, @Param('connectionId') connectionId: string, @Headers(SIGNATURE_HEADER) signature: string | undefined, @Body() body: unknown) {
    // Same answer for an unknown connection and a bad signature: do not reveal which connections exist.
    const bad = () => new ProblemException(401, 'Unauthorized', 'Invalid webhook signature');
    if (!z.string().uuid().safeParse(tenantId).success || !z.string().uuid().safeParse(connectionId).success) throw bad();
    const c = await this.connections.load(tenantId, connectionId);
    if (!c || !c.active) throw bad();
    if (!verifyWebhook(c.conn.secrets.webhookSecret ?? '', signature, body)) throw bad();
    const events = c.provider.normalizeEvents(body);
    if (!events.length) throw notFound('No recognisable events in the payload');
    return { data: await this.calls.ingest(tenantId, connectionId, events) };
  }
}

/**
 * Unauthenticated playback of a BPO-portal recording link. The HMAC in the link (tenant, programme, call, portal user,
 * expiry) is the authorisation; every miss answers the same 404 so links reveal nothing.
 */
@ApiExcludeController()
@Controller('portal/bpo/recordings')
export class PortalRecordingController {
  constructor(private readonly recordings: RecordingsService) {}

  @Get(':tenantId/:programmeId/:callId/:userId/audio')
  async audio(@Param('tenantId') tenantId: string, @Param('programmeId') programmeId: string, @Param('callId') callId: string, @Param('userId') userId: string,
    @Query('exp') exp: string, @Query('sig') sig: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    const r = await this.recordings.playPortal(tenantId, programmeId, callId, userId, Number(exp), sig ?? '', req.header('range'));
    if (!r) throw notFound('Recording not found');
    res.status(r.stream.status).set({ ...r.stream.headers, 'cache-control': 'private, no-store' });
    if (!r.stream.body) {
      res.end();
      return;
    }
    const reader = r.stream.body.getReader();
    req.on('close', () => void reader.cancel().catch(() => undefined));
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(value);
    }
    res.end();
  }
}
