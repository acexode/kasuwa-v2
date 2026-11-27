import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { systemContext } from '../../core/request-context/request-context';
import { NotificationService } from '../notifications/notifications.service';
import { TimelineActivityService } from '../timeline/timeline.service';
import { registerTimelineActivityType } from '../timeline/timeline.registry';

type Rotten = { id: string; name: string; owner_id: string | null; stage: string; programme_id: string | null; days: number };

/**
 * Deal rotting: an open deal that has sat in a stage longer than the stage's `rotAfterDays` is flagged once (the flag
 * clears on the next stage change, see SalesHooks) and its owner is notified.
 */
@Injectable()
export class RottingService implements OnModuleInit {
  private readonly log = new Logger(RottingService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly db: DbService,
    private readonly outbox: OutboxService,
    private readonly notifications: NotificationService,
    private readonly timeline: TimelineActivityService,
    @Optional() @Inject(WorkerRegistry) private readonly workers?: WorkerRegistry,
  ) {}

  onModuleInit(): void {
    registerTimelineActivityType({ name: 'opportunity.rotting', label: 'Deal is rotting', icon: 'alert-triangle' });
    this.workers?.register({ name: 'w41-deal-rotting', start: () => this.startTimer(), stop: () => this.stopTimer() });
  }

  /** Runs every 6 hours (idempotent: only unflagged deals are touched), so "nightly" needs no cron library. */
  private startTimer(): void {
    if (this.timer) return;
    const tick = () => void this.scanAll().catch((e: Error) => this.log.error(`rotting scan failed: ${e.message}`));
    this.timer = setInterval(tick, 6 * 3600_000);
    this.timer.unref();
    setTimeout(tick, 30_000).unref();
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async scanAll(): Promise<number> {
    const tenants = await rows<{ id: string }>(this.db.ownerDb, sql`select id from tenant where status = 'active'`);
    let n = 0;
    for (const t of tenants) {
      try {
        n += (await this.scan(t.id)).length;
      } catch (e) {
        this.log.error(`rotting scan failed for tenant ${t.id}: ${(e as Error).message}`);
      }
    }
    return n;
  }

  /** Flags newly rotten deals for one tenant and notifies owners. Returns the flagged opportunity ids. */
  async scan(tenantId: string, now = new Date()): Promise<string[]> {
    const ctx = systemContext(tenantId);
    const flagged = await this.db.withTenantTx(ctx, async (tx) => {
      const found = await rows<Rotten>(tx, sql`
        select o.id, o.name, o.owner_id, o.stage, o.programme_id, ps.rot_after_days as days
        from opportunity o
        join pipeline p on p.deleted_at is null and p.id = coalesce(o.pipeline_id, (select id from pipeline where is_default and deleted_at is null and object_api_name = 'opportunity' limit 1))
        join pipeline_stage ps on ps.pipeline_id = p.id and ps.stage_key = o.stage and ps.deleted_at is null
        where o.deleted_at is null and not o.is_rotting and ps.stage_type = 'OPEN' and ps.rot_after_days is not null
          and coalesce(o.stage_entered_at, o.updated_at) + (ps.rot_after_days * interval '1 day') <= ${now.toISOString()}::timestamptz
        for update of o skip locked`);
      for (const o of found) {
        await tx.execute(sql`update opportunity set is_rotting = true, rotting_since = ${now.toISOString()}::timestamptz where id = ${o.id}::uuid`);
        await this.outbox.emit(tx, ctx, { type: 'opportunity.rotting', object: 'opportunity', recordId: o.id, payload: { stage: o.stage, afterDays: o.days, ownerId: o.owner_id } });
        await this.timeline.recordInTx(tx, ctx, {
          name: 'opportunity.rotting', target: { object: 'opportunity', id: o.id }, programmeId: o.programme_id,
          properties: { stage: o.stage, afterDays: o.days },
        });
      }
      return found;
    });
    for (const o of flagged) {
      if (!o.owner_id) continue;
      await this.notifications.notify(tenantId, {
        memberIds: [o.owner_id], type: 'opportunity.rotting', title: `${o.name} is rotting`,
        body: `No stage change in ${o.days} days (stage ${o.stage}).`, link: `/objects/opportunity/${o.id}`, data: { opportunityId: o.id },
      });
    }
    return flagged.map((o) => o.id);
  }
}
