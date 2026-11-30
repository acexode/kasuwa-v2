import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { Response } from 'express';
import { RedisService } from '../../core/redis/redis.module';
import type { RequestContext } from '../../core/request-context/request-context';

export const ccChannel = (tenantId: string): string => `kasuwa:cc:${tenantId}`;

/** A realtime message for the contact-centre UI. `memberId` targets one agent; null goes to every client in the tenant. */
export type CcMessage = { type: 'screen-pop' | 'agent.state' | 'call.updated' | 'wallboard'; memberId: string | null; programmeId?: string | null; data: unknown };

type Client = { ctx: RequestContext; res: Response; topics: Set<string> };

/**
 * Own SSE channel for screen-pops and wallboard refreshes (the core stream only carries `record.*`).
 * Publishers (API or worker) write to Redis; every API process fans out to its connected browsers.
 */
@Injectable()
export class CcHub implements OnApplicationShutdown {
  private readonly log = new Logger(CcHub.name);
  private readonly clients = new Set<Client>();
  private sub?: Redis;

  constructor(private readonly redis: RedisService) {}

  async publish(tenantId: string, msg: CcMessage): Promise<void> {
    await this.redis.client.publish(ccChannel(tenantId), JSON.stringify({ tenantId, ...msg }));
  }

  private async ensureSubscribed(): Promise<void> {
    if (this.sub) return;
    const sub = this.redis.duplicate();
    this.sub = sub;
    sub.on('pmessage', (_p, _c, message) => this.fanOut(message));
    await sub.psubscribe('kasuwa:cc:*');
  }

  async add(client: Client): Promise<() => void> {
    await this.ensureSubscribed();
    this.clients.add(client);
    return () => this.clients.delete(client);
  }

  private fanOut(message: string): void {
    let m: CcMessage & { tenantId: string };
    try {
      m = JSON.parse(message) as CcMessage & { tenantId: string };
    } catch {
      return;
    }
    for (const c of this.clients) {
      if (c.ctx.tenantId !== m.tenantId) continue;
      if (m.memberId && m.memberId !== c.ctx.memberId) continue;
      if (m.programmeId && c.ctx.programmeIds !== '*' && !c.ctx.programmeIds.includes(m.programmeId)) continue;
      if (c.topics.size && !c.topics.has(m.type)) continue;
      try {
        c.res.write(`event: ${m.type}\ndata: ${JSON.stringify(m.data)}\n\n`);
      } catch (e) {
        this.log.warn(`could not deliver ${m.type}: ${(e as Error).message}`);
      }
    }
  }

  onApplicationShutdown(): void {
    for (const c of this.clients) c.res.end();
    this.clients.clear();
  }
}
