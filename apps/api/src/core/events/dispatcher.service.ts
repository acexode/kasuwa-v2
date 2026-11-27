import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DbService, rows, toIso } from '../db/db.service';
import { RedisService } from '../redis/redis.module';
import { EventRegistry } from './event-registry';
import { EVENTS_QUEUE, type KasuwaEvent } from './events.types';

type OutboxRow = { id: string; tenant_id: string; type: string; object: string | null; record_id: string | null; payload: Record<string, unknown>; actor: KasuwaEvent['actor']; created_at: string | Date };

/** Moves outbox rows to the `events` BullMQ queue (or runs subscribers inline in tests). */
@Injectable()
export class OutboxDispatcher {
  private queue?: Queue;

  constructor(
    private readonly dbs: DbService,
    private readonly redis: RedisService,
    private readonly registry: EventRegistry,
  ) {}

  getQueue(): Queue {
    this.queue ??= new Queue(EVENTS_QUEUE, { connection: this.redis.options });
    return this.queue;
  }

  async closeQueue(): Promise<void> {
    await this.queue?.close();
    this.queue = undefined;
  }

  private toEvent(r: OutboxRow): KasuwaEvent {
    return { id: r.id, tenantId: r.tenant_id, type: r.type, object: r.object, recordId: r.record_id, payload: r.payload, actor: r.actor, createdAt: toIso(r.created_at) };
  }

  /**
   * Publishes up to `limit` pending events. Runs as the table owner because it reads across tenants.
   * `inline: true` runs subscribers in this process instead of queueing (integration tests).
   */
  async dispatchPending(opts: { limit?: number; inline?: boolean } = {}): Promise<number> {
    return this.dbs.ownerDb.transaction(async (tx) => {
      const pending = await rows<OutboxRow>(tx, sql`select * from outbox_event where dispatched_at is null order by id limit ${opts.limit ?? 200} for update skip locked`);
      for (const r of pending) {
        const event = this.toEvent(r);
        if (opts.inline) await this.registry.dispatch(event);
        else await this.getQueue().add(event.type, event, { jobId: event.id, attempts: 3, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 });
      }
      if (pending.length) await tx.execute(sql`update outbox_event set dispatched_at = now() where id = any(${`{${pending.map((p) => p.id).join(',')}}`}::uuid[])`);
      return pending.length;
    });
  }
}
