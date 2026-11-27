import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Worker } from 'bullmq';
import { APP_CONFIG, type AppConfig } from '../../core/config/config';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext } from '../../core/request-context/request-context';
import { ApprovalsService } from '../approvals/approvals.service';
import { LogicFunctionsService } from '../logic-functions/logic-functions.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { DELIVERIES_QUEUE, isWorkerProcess, RUNS_QUEUE, WF_MAINTENANCE_QUEUE, WorkflowQueues } from './queues';
import { RunEngineService } from './run-engine.service';
import { WorkflowEventsService } from './workflow-events.service';

/**
 * Starts the S5 consumers (runs, webhook deliveries, maintenance cron) in the worker process only.
 * The HTTP process only produces jobs. `WORKER_INLINE=true` runs them in the API process (dev).
 */
@Injectable()
export class WorkflowsRuntime implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger(WorkflowsRuntime.name);
  private workers: Worker[] = [];

  constructor(
    private readonly redis: RedisService,
    private readonly queues: WorkflowQueues,
    private readonly engine: RunEngineService,
    private readonly events: WorkflowEventsService,
    private readonly webhooks: WebhooksService,
    private readonly fns: LogicFunctionsService,
    private readonly approvals: ApprovalsService,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!isWorkerProcess(this.cfg.WORKER_INLINE) || process.env.VITEST) return;
    await this.start();
  }

  async start(): Promise<void> {
    if (this.workers.length) return;
    const connection = this.redis.options;
    this.workers.push(
      new Worker(RUNS_QUEUE, (job) => this.engine.process(job.data.tenantId as string, job.data.runId as string), { connection, concurrency: 10 }),
      new Worker(DELIVERIES_QUEUE, (job) => this.webhooks.deliver(job.data.tenantId as string, job.data.deliveryId as string), { connection, concurrency: 10 }),
      new Worker(WF_MAINTENANCE_QUEUE, (job) => this.maintenance(job.name), { connection, concurrency: 1 }),
    );
    for (const w of this.workers) w.on('error', (e) => this.log.error(e.message));
    const q = this.queues.queue(WF_MAINTENANCE_QUEUE);
    await q.upsertJobScheduler('wake', { every: 15_000 }, { name: 'wake' });
    await q.upsertJobScheduler('tick', { every: 60_000 }, { name: 'tick' });
    await q.upsertJobScheduler('stale', { every: 2 * 60_000 }, { name: 'stale' });
    await q.upsertJobScheduler('retention', { every: 60 * 60_000 }, { name: 'retention' });
    this.log.log('workflow workers started');
  }

  /** Runs one maintenance job. Exposed for tests. */
  async maintenance(name: string): Promise<void> {
    if (name === 'wake') { await this.engine.wakeDue(); return; }
    for (const t of await this.events.tenants()) {
      try {
        if (name === 'tick') {
          await this.events.tick(t.id, t.tz);
          await this.fns.tick(t.id, t.tz);
          await this.approvals.escalateDue(t.id);
        } else if (name === 'stale') await this.engine.recoverStale(t.id);
        else if (name === 'retention') await this.engine.prune(t.id);
      } catch (e) {
        this.log.error(`${name} failed for tenant ${t.id}: ${(e as Error).message}`);
      }
    }
    void systemContext;
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled(this.workers.map((w) => w.close()));
    this.workers = [];
  }
}
