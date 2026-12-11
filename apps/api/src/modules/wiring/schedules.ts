import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext } from '../../core/request-context/request-context';
import { AgentService } from '../ai/agents/agent.service';
import { AiGateway } from '../ai/gateway/gateway.service';
import { AuditService } from '../audit/audit.service';
import { BookingService } from '../calendar/booking.service';
import { KeyRotationService } from '../compliance/key-rotation.service';
import { OptinService } from '../compliance/optin.service';
import { UsageService } from '../usage/usage.service';
import { DailySummaryService } from './daily-summary.service';
import { WorkspaceLifecycleService } from './workspace-lifecycle.service';
import { QUEUE_JOB_DEFAULTS } from '../../core/queue-defaults';

export const SCHEDULE_QUEUE = 'w3-schedules';

/** Cron entry points other streams documented ("call it from a cron") and nobody had scheduled yet. */
export const SCHEDULES = {
  /** S7: cron-triggered agents and closed batches. */
  'agents-tick': { every: 60_000 },
  /** S7: audit retention delete and next month's partition. */
  'audit-cleanup': { pattern: '15 3 * * *' },
  /** S7: expired credit grants roll over (capped), per tenant. */
  'usage-rollover': { pattern: '30 3 * * *' },
  /** S7: AI prompt/response audit older than each tenant's retention, per tenant. */
  'ai-log-purge': { pattern: '45 3 * * *' },
  /** W23-D: booking WhatsApp reminders an hour before the start. */
  'booking-reminders': { every: 60_000 },
  /** W23-D: picks up an encryption key rotation that a restart interrupted. */
  'key-rotation-resume': { every: 30_000 },
  /** W23-D: opt-in requests that were never confirmed expire. */
  'optin-expire': { pattern: '20 4 * * *' },
  /** W23-A: opt-in daily summary emails, due at each member's own hour (hourly tick). */
  'daily-summary': { pattern: '2 * * * *' },
  /** Deleted workspaces: notice to members, 7-day reminder, then the permanent purge. */
  'workspace-lifecycle': { every: 5 * 60_000 },
} as const;
export type ScheduleName = keyof typeof SCHEDULES;

@Injectable()
export class ModuleSchedules implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('ModuleSchedules');
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    private readonly workers: WorkerRegistry,
    private readonly redis: RedisService,
    private readonly db: DbService,
    private readonly agents: AgentService,
    private readonly audit: AuditService,
    private readonly usage: UsageService,
    private readonly gateway: AiGateway,
    private readonly bookings: BookingService,
    private readonly optins: OptinService,
    private readonly rotation: KeyRotationService,
    private readonly summaries: DailySummaryService,
    private readonly lifecycle: WorkspaceLifecycleService,
  ) {}

  onModuleInit(): void {
    this.workers.register({ name: 'w3-schedules', start: () => this.start(), stop: () => this.stop() });
  }

  async start(): Promise<void> {
    if (this.worker) return;
    const connection = this.redis.options;
    this.queue = new Queue(SCHEDULE_QUEUE, { connection, defaultJobOptions: QUEUE_JOB_DEFAULTS });
    for (const [name, opts] of Object.entries(SCHEDULES)) await this.queue.upsertJobScheduler(name, opts, { name });
    this.worker = new Worker(SCHEDULE_QUEUE, (job) => this.run(job.name as ScheduleName), { connection, concurrency: 1 });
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

  private async tenants(): Promise<string[]> {
    return (await rows<{ id: string }>(this.db.ownerDb, sql`select id from tenant where status = 'active'`)).map((t) => t.id);
  }

  /** Runs one job. One tenant failing never stops the others. Exposed for tests and manual triggering. */
  async run(name: ScheduleName): Promise<number> {
    if (name === 'agents-tick') return this.agents.tickAll();
    if (name === 'audit-cleanup') return this.audit.cleanup();
    if (name === 'booking-reminders') return this.bookings.sendDueReminders();
    if (name === 'optin-expire') return this.optins.expireStale();
    if (name === 'key-rotation-resume') return this.rotation.resumeInterrupted();
    if (name === 'workspace-lifecycle') return this.lifecycle.run();
    let total = 0;
    for (const tenantId of await this.tenants()) {
      try {
        total += name === 'usage-rollover' ? await this.usage.rolloverExpired(tenantId) : name === 'daily-summary' ? await this.summaries.runForTenant(tenantId) : await this.gateway.purgeCallLogs(systemContext(tenantId));
      } catch (e) {
        this.log.error(`${name} failed for tenant ${tenantId}: ${(e as Error).message}`);
      }
    }
    return total;
  }
}
