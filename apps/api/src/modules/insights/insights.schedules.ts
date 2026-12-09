import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext } from '../../core/request-context/request-context';
import { AnomalyService } from './anomaly.service';
import { KIND_OF_OBJECT } from './scoring.logic';
import { ScoringService } from './scoring.service';
import { WarehouseService } from './warehouse.service';
import { QUEUE_JOB_DEFAULTS } from '../../core/queue-defaults';

export const INSIGHTS_QUEUE = 'w47-insights';
export const INSIGHT_JOBS = {
  'anomaly-scan': { pattern: '10 * * * *' },
  'rescore-all': { pattern: '20 2 * * *' },
  'warehouse-tick': { every: 15 * 60_000 },
} as const;
export type InsightJob = keyof typeof INSIGHT_JOBS;

/** Crons for anomaly scans, nightly rescoring and warehouse sync. Each runs per active tenant; one tenant failing never stops the rest. */
@Injectable()
export class InsightsSchedules implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('InsightsSchedules');
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    private readonly workers: WorkerRegistry,
    private readonly redis: RedisService,
    private readonly db: DbService,
    private readonly anomalies: AnomalyService,
    private readonly scoring: ScoringService,
    private readonly warehouse: WarehouseService,
  ) {}

  onModuleInit(): void {
    this.workers.register({ name: INSIGHTS_QUEUE, start: () => this.start(), stop: () => this.stop() });
  }

  async start(): Promise<void> {
    if (this.worker) return;
    const connection = this.redis.options;
    this.queue = new Queue(INSIGHTS_QUEUE, { connection, defaultJobOptions: QUEUE_JOB_DEFAULTS });
    for (const [name, opts] of Object.entries(INSIGHT_JOBS)) await this.queue.upsertJobScheduler(name, opts, { name });
    this.worker = new Worker(INSIGHTS_QUEUE, (job) => this.run(job.name as InsightJob), { connection, concurrency: 1 });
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

  async run(job: InsightJob): Promise<void> {
    for (const tenantId of await this.tenants()) {
      const ctx = systemContext(tenantId);
      try {
        if (job === 'anomaly-scan') await this.anomalies.scan(ctx);
        else if (job === 'rescore-all') for (const object of Object.keys(KIND_OF_OBJECT)) await this.scoring.rescoreAll(ctx, object).catch(() => undefined);
        else await this.warehouse.runDue(tenantId);
      } catch (e) {
        this.log.warn(`${job} failed for tenant ${tenantId}: ${(e as Error).message}`);
      }
    }
  }
}
