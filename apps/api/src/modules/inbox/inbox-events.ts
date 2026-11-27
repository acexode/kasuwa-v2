import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { RedisService } from '../../core/redis/redis.module';

export type InboxEvent = {
  type: 'message' | 'message.status' | 'conversation' | 'presence' | 'sla';
  conversationId: string;
  programmeId?: string | null;
  data?: Record<string, unknown>;
};

const CH = (tenantId: string): string => `kasuwa:inbox:${tenantId}`;
const STALE_MS = 25_000;

export type Viewer = { memberId: string; name: string; state: 'viewing' | 'typing'; at: number };

/**
 * Realtime for the inbox (new messages, assignment changes, "someone else is typing/viewing"). It rides on its own Redis
 * channel and SSE endpoint so the core `record.*` stream stays untouched. Presence is a Redis hash per conversation.
 */
@Injectable()
export class InboxEvents implements OnApplicationShutdown {
  private readonly log = new Logger(InboxEvents.name);
  private readonly clients = new Set<{ tenantId: string; programmeIds: string[] | '*'; send: (e: InboxEvent) => void }>();
  private sub?: Redis;

  constructor(private readonly redis: RedisService) {}

  async publish(tenantId: string, e: InboxEvent): Promise<void> {
    try {
      await this.redis.client.publish(CH(tenantId), JSON.stringify(e));
    } catch (err) {
      this.log.warn(`publish failed: ${(err as Error).message}`);
    }
  }

  async subscribe(tenantId: string, programmeIds: string[] | '*', send: (e: InboxEvent) => void): Promise<() => void> {
    if (!this.sub) {
      const sub = this.redis.duplicate();
      this.sub = sub;
      sub.on('pmessage', (_p, channel, message) => {
        const tenant = channel.slice('kasuwa:inbox:'.length);
        let e: InboxEvent;
        try { e = JSON.parse(message) as InboxEvent; } catch { return; }
        for (const c of this.clients) {
          if (c.tenantId !== tenant) continue;
          if (c.programmeIds !== '*' && e.programmeId && !c.programmeIds.includes(e.programmeId)) continue;
          c.send(e);
        }
      });
      await sub.psubscribe('kasuwa:inbox:*');
    }
    const client = { tenantId, programmeIds, send };
    this.clients.add(client);
    return () => this.clients.delete(client);
  }

  private key(tenantId: string, conversationId: string): string {
    return `kasuwa:inbox:presence:${tenantId}:${conversationId}`;
  }

  /** Heartbeat from an agent's browser. `left` removes the entry. */
  async setPresence(tenantId: string, conversationId: string, v: { memberId: string; name: string; state: 'viewing' | 'typing' | 'left' }, programmeId?: string | null): Promise<Viewer[]> {
    const key = this.key(tenantId, conversationId);
    if (v.state === 'left') await this.redis.client.hdel(key, v.memberId);
    else await this.redis.client.hset(key, v.memberId, JSON.stringify({ memberId: v.memberId, name: v.name, state: v.state, at: Date.now() } satisfies Viewer));
    await this.redis.client.expire(key, 120);
    const viewers = await this.viewers(tenantId, conversationId);
    await this.publish(tenantId, { type: 'presence', conversationId, programmeId, data: { viewers } });
    return viewers;
  }

  async viewers(tenantId: string, conversationId: string): Promise<Viewer[]> {
    const all = await this.redis.client.hgetall(this.key(tenantId, conversationId));
    const now = Date.now();
    return Object.values(all).map((s) => JSON.parse(s) as Viewer).filter((v) => now - v.at < STALE_MS);
  }

  onApplicationShutdown(): void {
    for (const c of this.clients) this.clients.delete(c);
  }
}
