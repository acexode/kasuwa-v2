import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { RecordsService } from '../../core/records/records.service';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext } from '../../core/request-context/request-context';
import { SlaService } from './sla.service';
import { QUEUE_JOB_DEFAULTS } from '../../core/queue-defaults';

export const SERVICE_QUEUE = 'w43-service';
export const SERVICE_JOBS = { 'sla-sweep': { every: 60_000 }, 'auto-close': { every: 15 * 60_000 } } as const;
export type ServiceJobName = keyof typeof SERVICE_JOBS;

/** Solved tickets close themselves after this long without a customer reply (a reply reopens them). */
export const AUTO_CLOSE_DAYS = 7;

@Injectable()
export class ServiceWorkers implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('ServiceWorkers');
  private worker?: Worker;
  private queue?: Queue;

  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    private readonly sla: SlaService,
    private readonly records: RecordsService,
    private readonly workers: WorkerRegistry,
  ) {}

  onModuleInit(): void {
    this.workers.register({ name: 'w43-service', start: () => this.start(), stop: () => this.stop() });
  }

  async start(): Promise<void> {
    if (this.worker) return;
    const connection = this.redis.options;
    this.queue = new Queue(SERVICE_QUEUE, { connection, defaultJobOptions: QUEUE_JOB_DEFAULTS });
    for (const [name, opts] of Object.entries(SERVICE_JOBS)) await this.queue.upsertJobScheduler(name, opts, { name });
    this.worker = new Worker(SERVICE_QUEUE, (job) => this.run(job.name as ServiceJobName), { connection, concurrency: 1 });
    this.worker.on('error', (e) => this.log.error(e.message));
  }

  async stop(): Promise<void> {
    const [w, q] = [this.worker, this.queue];
    this.worker = undefined;
    this.queue = undefined;
    await w?.close();
    await q?.close();
  }

  async onApplicationShutdown(): Promise<void> { await this.stop(); }

  private async tenants(): Promise<string[]> {
    return (await rows<{ id: string }>(this.db.ownerDb, sql`select id from tenant where status = 'active'`)).map((t) => t.id);
  }

  /** One job across all tenants; a failing tenant never blocks the others. */
  async run(job: ServiceJobName): Promise<void> {
    for (const tenantId of await this.tenants()) {
      try {
        if (job === 'sla-sweep') { await this.sla.sweep(tenantId); await this.sla.flushNotifications(); }
        else await this.autoClose(tenantId);
      } catch (e) {
        this.log.warn(`${job} failed for tenant ${tenantId}: ${(e as Error).message}`);
      }
    }
  }

  async autoClose(tenantId: string, now = new Date()): Promise<number> {
    const sys = systemContext(tenantId);
    const cutoff = new Date(now.getTime() - AUTO_CLOSE_DAYS * 86_400_000).toISOString();
    const ids = await this.db.withTenantTx(sys, (tx) => rows<{ id: string }>(tx, sql`select id from ticket where status = 'solved' and solved_at <= ${cutoff} and deleted_at is null limit 200`));
    for (const { id } of ids) await this.db.withTenantTx(sys, (tx) => this.records.update(tx, sys, 'ticket', id, { status: 'closed' }));
    return ids.length;
  }
}
