import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { WallboardLiveService } from './live.service';
import { WallboardsService } from './wallboards.service';

const uuid = z.string().uuid();
const board = z.object({
  name: z.string().min(1).max(120), source: z.string().optional(), campaign: z.string().max(120).nullable().optional(), programmeId: uuid.nullable().optional(),
  widgets: z.array(z.string()).max(12).optional(), slaSeconds: z.number().int().min(1).max(3600).optional(), refreshSeconds: z.number().int().min(2).max(300).optional(),
});

@ApiTags('wallboards')
@Controller('wallboards')
export class WallboardsController {
  constructor(private readonly svc: WallboardsService, private readonly liveSvc: WallboardLiveService) {}

  @Get()
  @TenantRoute()
  async list(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.list(ctx) };
  }

  /** The in-app Wallboard: figures, queue table, agent states and items needing attention. `queue` limits it to one voice queue. */
  @Get('live')
  @TenantRoute()
  async live(@Ctx() ctx: RequestContext, @Query('queue') queue?: string) {
    return { data: await this.liveSvc.live(ctx, queue ? parse(uuid, queue, 'queue') : undefined) };
  }

  @Post('live/nudge')
  @TenantRoute()
  @HttpCode(200)
  async nudge(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(z.object({ memberId: uuid, kind: z.literal('break_over') }), body);
    return { data: await this.liveSvc.nudge(ctx, b.memberId, b.kind) };
  }

  @Post()
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.create(ctx, parse(board, body)) };
  }

  @Get(':id')
  @TenantRoute()
  async get(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.get(ctx, id) };
  }

  @Patch(':id')
  @TenantRoute()
  async update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.update(ctx, id, parse(board.partial(), body)) };
  }

  @Delete(':id')
  @TenantRoute()
  @HttpCode(204)
  async remove(@Ctx() ctx: RequestContext, @Param('id') id: string): Promise<void> {
    await this.svc.remove(ctx, id);
  }

  @Get(':id/snapshot')
  @TenantRoute()
  async snapshot(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.snapshot(ctx, id) };
  }

  /** Server-sent events: a fresh snapshot every `refreshSeconds`. EventSource cannot set headers, so pass `?access_token=&tenant=`. */
  @Get(':id/stream')
  @TenantRoute()
  async stream(@Ctx() ctx: RequestContext, @Param('id') id: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    const first = await this.svc.snapshot(ctx, id); // 404/403 before any stream headers go out
    res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const send = (d: unknown) => res.write(`event: snapshot\ndata: ${JSON.stringify(d)}\n\n`);
    send(first);
    let busy = false;
    const timer = setInterval(() => {
      if (busy) return;
      busy = true;
      this.svc.snapshot(ctx, id).then(send).catch(() => res.end()).finally(() => { busy = false; });
    }, Math.max(2, first.board.refreshSeconds) * 1000);
    const limit = setTimeout(() => res.end(), 15 * 60 * 1000);
    req.on('close', () => {
      clearInterval(timer);
      clearTimeout(limit);
    });
  }
}
