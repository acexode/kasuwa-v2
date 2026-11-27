import { Controller, Get, Injectable, Logger, OnApplicationShutdown, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Redis } from 'ioredis';
import type { Request, Response } from 'express';
import { Ctx, TenantRoute } from '../auth/guards';
import { PermissionService } from '../permissions/permission.service';
import { RedisService } from '../redis/redis.module';
import type { RequestContext } from '../request-context/request-context';
import { realtimeChannel, type KasuwaEvent } from './events.types';
import { OnKasuwaEvent } from './on-event.decorator';

const MAX_STREAM_MS = 15 * 60 * 1000; // short enough that role changes and token expiry take effect on reconnect
const HEARTBEAT_MS = 20_000;

type Client = { ctx: RequestContext; res: Response };

/** Worker side: fans every event out to Redis pub/sub so API processes can push it to browsers. */
@Injectable()
export class RealtimePublisher {
  constructor(private readonly redis: RedisService) {}

  @OnKasuwaEvent('*')
  async publish(event: KasuwaEvent): Promise<void> {
    await this.redis.client.publish(realtimeChannel(event.tenantId), JSON.stringify(event));
  }
}

/** API side: one Redis subscription, many SSE clients. Filters per client by tenant, programme and permissions. */
@Injectable()
export class RealtimeHub implements OnApplicationShutdown {
  private readonly log = new Logger(RealtimeHub.name);
  private readonly clients = new Set<Client>();
  private sub?: Redis;

  constructor(
    private readonly redis: RedisService,
    private readonly permissions: PermissionService,
  ) {}

  private async ensureSubscribed(): Promise<void> {
    if (this.sub) return;
    const sub = this.redis.duplicate();
    this.sub = sub;
    sub.on('pmessage', (_pattern, _channel, message) => {
      void this.fanOut(message);
    });
    await sub.psubscribe('kasuwa:events:*');
  }

  async add(client: Client): Promise<() => void> {
    await this.ensureSubscribed();
    this.clients.add(client);
    return () => this.clients.delete(client);
  }

  private visible(ctx: RequestContext, programmeId: unknown): boolean {
    if (programmeId === null || programmeId === undefined || ctx.programmeIds === '*') return true;
    return ctx.programmeIds.includes(programmeId as string);
  }

  private async fanOut(message: string): Promise<void> {
    let event: KasuwaEvent;
    try {
      event = JSON.parse(message) as KasuwaEvent;
    } catch {
      return;
    }
    if (!event.type.startsWith('record.') || !event.object) return;
    for (const c of this.clients) {
      if (c.ctx.tenantId !== event.tenantId) continue;
      try {
        const payload = event.payload as Record<string, unknown>;
        if (!this.visible(c.ctx, payload.programmeId)) continue;
        const access = await this.permissions.objectAccess(c.ctx, event.object);
        if (!access.read) continue;
        const readable = await this.permissions.readableFields(c.ctx, event.object);
        const safe: Record<string, unknown> = { ...payload };
        for (const k of ['record', 'before', 'after']) {
          if (safe[k] && typeof safe[k] === 'object') safe[k] = this.permissions.stripUnreadable(readable, safe[k] as Record<string, unknown>);
        }
        if (Array.isArray(safe.changedFields)) safe.changedFields = (safe.changedFields as string[]).filter((f) => readable.has(f));
        c.res.write(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify({ ...event, payload: safe })}\n\n`);
      } catch (e) {
        this.log.warn(`could not deliver ${event.type}: ${(e as Error).message}`);
      }
    }
  }

  onApplicationShutdown(): void {
    for (const c of this.clients) c.res.end();
    this.clients.clear();
  }
}

@ApiTags('events')
@Controller('events')
@TenantRoute()
export class EventsController {
  constructor(private readonly hub: RealtimeHub) {}

  @Get('stream')
  @ApiOperation({ summary: 'Server-sent events: record.* events the caller may read in the current tenant. EventSource cannot set headers, so pass ?access_token= and ?tenant= instead.' })
  async stream(@Ctx() ctx: RequestContext, @Req() req: Request, @Res() res: Response): Promise<void> {
    res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write(': connected\n\n');
    const remove = await this.hub.add({ ctx, res });
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    const limit = setTimeout(() => res.end(), MAX_STREAM_MS);
    req.on('close', () => {
      clearInterval(heartbeat);
      clearTimeout(limit);
      remove();
    });
  }
}
