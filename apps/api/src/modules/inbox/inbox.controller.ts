import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { RoutingService } from '../routing/routing.service';
import { ConversationsService, presentConversation } from './conversations.service';
import { InboxEvents } from './inbox-events';
import { InboxService } from './inbox.service';

const Assign = z.object({ memberId: z.string().uuid().nullish(), queueId: z.string().uuid().nullish() });
const Presence = z.object({ state: z.enum(['viewing', 'typing', 'left']) });

@ApiTags('inbox')
@Controller('inbox')
export class InboxController {
  constructor(
    private readonly convs: ConversationsService,
    private readonly inbox: InboxService,
    private readonly routing: RoutingService,
    private readonly events: InboxEvents,
  ) {}

  @Get('conversations')
  @TenantRoute()
  async list(
    @Ctx() ctx: RequestContext, @Query('filter') filter?: string, @Query('status') status?: string, @Query('channel') channel?: string,
    @Query('queueId') queueId?: string, @Query('q') q?: string, @Query('limit') limit?: string, @Query('cursor') cursor?: string,
  ) {
    return this.convs.list(ctx, { filter, status, channel, queueId, q, limit: limit ? Number(limit) : undefined, cursor });
  }

  @Get('conversations/:id')
  @TenantRoute()
  async get(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.convs.get(ctx, id) };
  }

  @Patch('conversations/:id')
  @TenantRoute()
  async update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.inbox.update(ctx, id, body) };
  }

  @Get('conversations/:id/messages')
  @TenantRoute()
  async messages(@Ctx() ctx: RequestContext, @Param('id') id: string, @Query('before') before?: string, @Query('limit') limit?: string) {
    return { data: await this.convs.messages(ctx, id, { before, limit: limit ? Number(limit) : undefined }) };
  }

  @Get('conversations/:id/panel')
  @TenantRoute()
  async panel(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.inbox.contactPanel(ctx, id) };
  }

  @Post('conversations/:id/reply')
  @TenantRoute()
  async reply(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.inbox.reply(ctx, id, body) };
  }

  @Post('conversations/:id/notes')
  @TenantRoute()
  async note(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.inbox.note(ctx, id, body) };
  }

  @Post('conversations/:id/status')
  @TenantRoute()
  async status(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.inbox.setStatus(ctx, id, body) };
  }

  @Post('conversations/:id/read')
  @HttpCode(204)
  @TenantRoute()
  async read(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.inbox.markRead(ctx, id);
  }

  @Post('conversations/:id/assign')
  @TenantRoute()
  async assign(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: presentConversation(await this.routing.assign(ctx, id, parse(Assign, body))) };
  }

  @Post('conversations/:id/contact')
  @TenantRoute()
  async link(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const { personId } = parse(z.object({ personId: z.string().uuid() }), body);
    return { data: await this.inbox.linkContact(ctx, id, personId) };
  }

  @Post('conversations/:id/create-contact')
  @TenantRoute()
  async createContact(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.inbox.createContact(ctx, id, body) };
  }

  @Post('conversations/:id/presence')
  @TenantRoute()
  async presence(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.inbox.presence(ctx, id, parse(Presence, body).state) };
  }

  @Post('conversations/:id/render')
  @TenantRoute()
  async render(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.inbox.renderCanned(ctx, id, body) };
  }

  @Post('bulk')
  @TenantRoute()
  async bulk(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.inbox.bulk(ctx, body) };
  }

  @Get('contacts/:personId/thread')
  @TenantRoute()
  async thread(@Ctx() ctx: RequestContext, @Param('personId') personId: string) {
    return { data: await this.convs.personThread(ctx, personId) };
  }

  @Get('canned')
  @TenantRoute()
  async canned(@Ctx() ctx: RequestContext) {
    return { data: await this.inbox.listCanned(ctx) };
  }

  @Post('canned')
  @TenantRoute()
  async createCanned(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.inbox.createCanned(ctx, body) };
  }

  @Patch('canned/:id')
  @TenantRoute()
  async updateCanned(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.inbox.updateCanned(ctx, id, body) };
  }

  @Delete('canned/:id')
  @HttpCode(204)
  @TenantRoute()
  async deleteCanned(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.inbox.deleteCanned(ctx, id);
  }

  /** SSE: new messages, assignment, SLA breaches and who is viewing or typing. The path ends in `/events/stream` so the guard accepts `?access_token=&tenant=`. */
  @Get('events/stream')
  @TenantRoute()
  async stream(@Ctx() ctx: RequestContext, @Req() req: Request, @Res() res: Response): Promise<void> {
    res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write(': connected\n\n');
    const off = await this.events.subscribe(ctx.tenantId, ctx.programmeIds, (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 20_000);
    const limit = setTimeout(() => res.end(), 15 * 60_000);
    req.on('close', () => {
      clearInterval(heartbeat);
      clearTimeout(limit);
      off();
    });
  }
}
