import { Injectable, Logger, OnApplicationShutdown, OnModuleInit, Optional } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext } from '../../core/request-context/request-context';
import { NotificationService } from '../notifications/notifications.service';
import { RoutingService } from '../routing/routing.service';
import { ConversationsService } from './conversations.service';
import { QUEUE_JOB_DEFAULTS } from '../../core/queue-defaults';

export const INBOX_TICK_QUEUE = 'w45-inbox-tick';

type DueRow = { id: string; programme_id: string | null; assignee_id: string | null; queue_id: string | null; kind: 'first' | 'next'; due: string; subject: string };

/** Once-a-minute housekeeping: wake snoozed threads, raise SLA breaches, overflow and drain queues. One tenant failing never stops the others. */
@Injectable()
export class InboxTickService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(InboxTickService.name);
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    private readonly workers: WorkerRegistry,
    private readonly outbox: OutboxService,
    private readonly routing: RoutingService,
    private readonly convs: ConversationsService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  onModuleInit(): void {
    this.workers.register({ name: 'w45-inbox-tick', start: () => this.start(), stop: () => this.stop() });
  }

  async start(): Promise<void> {
    if (this.worker) return;
    const connection = this.redis.options;
    this.queue = new Queue(INBOX_TICK_QUEUE, { connection, defaultJobOptions: QUEUE_JOB_DEFAULTS });
    await this.queue.upsertJobScheduler('inbox-tick', { every: 30_000 }, { name: 'tick' });
    this.worker = new Worker(INBOX_TICK_QUEUE, () => this.runAll().then(() => undefined), { connection, concurrency: 1 });
    this.worker.on('error', (e) => this.log.error(e.message));
  }

  async stop(): Promise<void> {
    const [w, q] = [this.worker, this.queue];
    this.worker = undefined;
    this.queue = undefined;
    await w?.close();
    await q?.close();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.stop();
  }

  async runAll(): Promise<{ woken: number; breaches: number; overflowed: number; assigned: number }> {
    const totals = { woken: 0, breaches: 0, overflowed: 0, assigned: 0 };
    const tenants = await rows<{ id: string }>(this.db.ownerDb, sql`select id from tenant where status = 'active'`);
    for (const t of tenants) {
      try {
        const r = await this.runTenant(t.id);
        totals.woken += r.woken;
        totals.breaches += r.breaches;
        totals.overflowed += r.overflowed;
        totals.assigned += r.assigned;
      } catch (e) {
        this.log.error(`inbox tick failed for tenant ${t.id}: ${(e as Error).message}`);
      }
    }
    return totals;
  }

  async runTenant(tenantId: string): Promise<{ woken: number; breaches: number; overflowed: number; assigned: number }> {
    const ctx = systemContext(tenantId, { type: 'system', id: 'inbox-tick' });
    const woken = await this.wakeSnoozed(tenantId);
    const breaches = await this.raiseBreaches(tenantId);
    const overflowed = await this.routing.overflow(ctx);
    const assigned = await this.routing.drain(ctx);
    return { woken, breaches, overflowed, assigned };
  }

  /** Snooze elapsed: the thread is open again and goes back to the queue if nobody owns it. */
  async wakeSnoozed(tenantId: string): Promise<number> {
    const ctx = systemContext(tenantId, { type: 'system', id: 'inbox-tick' });
    const woke = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; programme_id: string | null; assignee_id: string | null }>(tx, sql`
      update conversation set status = 'OPEN', snoozed_until = null, queued_at = case when assignee_id is null then now() else queued_at end, updated_at = now()
      where status = 'SNOOZED' and snoozed_until <= now() and deleted_at is null returning id, programme_id, assignee_id`));
    for (const w of woke) {
      await this.convs.publish(ctx, { id: w.id, programme_id: w.programme_id }, 'conversation', { change: 'woke' });
      if (w.assignee_id) await this.notifications?.notify(tenantId, { memberIds: [w.assignee_id], type: 'conversation.snooze_ended', title: 'A snoozed conversation is back', link: `/inbox?conversation=${w.id}` }).catch(() => undefined);
    }
    return woke.length;
  }

  /** First-response and next-response timers that ran out. Each arming raises one event (the flag resets when the timer is re-armed). */
  async raiseBreaches(tenantId: string): Promise<number> {
    const ctx = systemContext(tenantId, { type: 'system', id: 'inbox-tick' });
    const due = await this.db.withTenantTx(ctx, async (tx) => {
      const rs = await rows<DueRow>(tx, sql`
        update conversation set sla_breached = true, updated_at = now()
        where status = 'OPEN' and deleted_at is null and not sla_breached
          and ((first_responded_at is null and first_response_due_at < now()) or next_response_due_at < now())
        returning id, programme_id, assignee_id, queue_id, subject,
          case when first_responded_at is null and first_response_due_at < now() then 'first' else 'next' end as kind,
          case when first_responded_at is null and first_response_due_at < now() then first_response_due_at else next_response_due_at end as due`);
      for (const r of rs) {
        await this.outbox.emit(tx, ctx, { type: 'conversation.sla_breached', object: 'conversation', recordId: r.id, payload: { conversationId: r.id, kind: r.kind, dueAt: new Date(r.due.replace(' ', 'T') + (r.due.endsWith('+00') ? ':00' : '')).toISOString(), assigneeId: r.assignee_id, queueId: r.queue_id, programmeId: r.programme_id } });
      }
      return rs;
    });
    for (const r of due) {
      await this.convs.publish(ctx, { id: r.id, programme_id: r.programme_id }, 'sla', { kind: r.kind });
      if (r.assignee_id) await this.notifications?.notify(tenantId, { memberIds: [r.assignee_id], type: 'conversation.sla_breached', title: r.kind === 'first' ? 'First response overdue' : 'Reply overdue', body: r.subject, link: `/inbox?conversation=${r.id}` }).catch(() => undefined);
    }
    return due.length;
  }
}
