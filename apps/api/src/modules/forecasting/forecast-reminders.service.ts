import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { NotificationService } from '../notifications/notifications.service';
import { FiscalService, type FiscalPeriod } from './fiscal.service';
import { ForecastService } from './forecast.service';
import { reminderDue } from './lock.logic';
import { QUEUE_JOB_DEFAULTS } from '../../core/queue-defaults';

export const FORECAST_REMINDER_QUEUE = 'w13c-forecast-reminders';
/** Hourly: a rep is reminded at most once a day, so the exact minute does not matter. */
const SCHEDULE = { pattern: '5 * * * *' } as const;
const ONE_DAY_MS = 20 * 3_600_000;

/** Reminds reps who have not submitted when the period's lock is near. One tenant failing never stops the others. */
@Injectable()
export class ForecastRemindersService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('ForecastReminders');
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    private readonly workers: WorkerRegistry,
    private readonly redis: RedisService,
    private readonly db: DbService,
    private readonly fiscal: FiscalService,
    private readonly forecast: ForecastService,
    private readonly notifications: NotificationService,
  ) {}

  onModuleInit(): void {
    this.workers.register({ name: FORECAST_REMINDER_QUEUE, start: () => this.start(), stop: () => this.stop() });
  }

  async start(): Promise<void> {
    if (this.worker) return;
    const connection = this.redis.options;
    this.queue = new Queue(FORECAST_REMINDER_QUEUE, { connection, defaultJobOptions: QUEUE_JOB_DEFAULTS });
    await this.queue.upsertJobScheduler('remind', SCHEDULE, { name: 'remind' });
    this.worker = new Worker(FORECAST_REMINDER_QUEUE, () => this.runAll().then(() => undefined), { connection, concurrency: 1 });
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

  async runAll(now = new Date()): Promise<number> {
    let sent = 0;
    const tenants = await rows<{ id: string }>(this.db.ownerDb, sql`select id from tenant where status = 'active'`);
    for (const t of tenants) {
      try {
        sent += await this.runTenant(t.id, now);
      } catch (e) {
        this.log.warn(`forecast reminders failed for tenant ${t.id}: ${(e as Error).message}`);
      }
    }
    return sent;
  }

  /** Returns how many reps were reminded. Exposed for tests and manual runs. */
  async runTenant(tenantId: string, now = new Date()): Promise<number> {
    const ctx = systemContext(tenantId, { type: 'system', id: 'forecast-reminders' });
    const settings = await this.forecast.getSettings(ctx);
    const period = await this.fiscal.current(ctx, settings.periodKind, now.toISOString().slice(0, 10));
    if (!period) return 0;
    const lock = await this.forecast.lockOf(ctx, period, settings, now);
    if (lock.locked || !reminderDue(now, new Date(lock.lockAt), settings.reminderHours)) return 0;

    return this.remind(ctx, period, settings.lockTimeZone, lock.lockAt, now);
  }

  /** Reminds every rep in the period who has not submitted and has not been reminded in the last 20 hours. Returns how many. */
  async remind(ctx: RequestContext, period: FiscalPeriod, timeZone: string, lockAt: string, now = new Date()): Promise<number> {
    const tenantId = ctx.tenantId;
    // Everyone in the period, whatever the caller may see: a manager's nudge must not skip reps outside their own visibility.
    const sys = systemContext(tenantId, { type: 'system', id: 'forecast-reminders' });
    const view = await this.forecast.byRole(sys, period.id);
    const submitted = new Set(view.submissions.map((s) => s.memberId));
    const recent = new Set(view.reminders.filter((r) => now.getTime() - new Date(r.sentAt).getTime() < ONE_DAY_MS).map((r) => r.memberId));
    const due = view.rows.map((r) => r.memberId).filter((id) => !submitted.has(id) && !recent.has(id));
    if (!due.length) return 0;

    const slug = (await row<{ slug: string }>(this.db.ownerDb, sql`select slug from tenant where id = ${tenantId}`))?.slug ?? '';
    const when = new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(lockAt));
    await this.notifications.notify(tenantId, {
      memberIds: due, type: 'forecast.lock_reminder', title: `Submit your ${period.name} forecast`,
      body: `The forecast locks ${when}. After that only a manager can reopen it.`, link: `/${slug}/revenue/forecast`, data: { periodId: period.id, lockAt },
    });
    await this.db.withTenantTx(sys, async (tx) => {
      for (const memberId of due) await tx.execute(sql`insert into forecast_reminder (tenant_id, period_id, member_id, sent_at) values (${tenantId}, ${period.id}, ${memberId}, ${now.toISOString()}::timestamptz)`);
    });
    return due.length;
  }
}
