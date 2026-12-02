import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { RedisService } from '../../core/redis/redis.module';
import { SegmentsService } from '../segments/segments.service';
import { SequencesService } from '../sequences/sequences.service';
import { AbExperimentsService } from './ab-experiments.service';
import { AbTestService } from './ab-tests.service';
import { ActivityService } from './activity.service';
import { BroadcastsService } from './broadcasts.service';
import { EventRemindersService } from './event-reminders.service';
import { JourneysService } from './journeys.service';
import { ScoringService } from './scoring.service';
import { QUEUE_JOB_DEFAULTS } from '../../core/queue-defaults';

export const MARKETING_QUEUE = 'w44-marketing';

/** Repeatable jobs; each loops over active tenants so one tenant's failure never blocks another. */
export const MARKETING_JOBS = {
  'segment-refresh': { every: 5 * 60_000 },
  'journey-tick': { every: 60_000 },
  'sequence-tick': { every: 60_000 },
  'broadcast-send': { every: 60_000 },
  'ab-decide': { every: 5 * 60_000 },
  'activity-sync': { every: 5 * 60_000 },
  'score-recompute': { every: 15 * 60_000 },
} as const;
export type MarketingJobName = keyof typeof MARKETING_JOBS;

@Injectable()
export class MarketingWorkers implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('MarketingWorkers');
  private worker?: Worker;
  private queue?: Queue;

  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    private readonly workers: WorkerRegistry,
    private readonly segments: SegmentsService,
    private readonly journeys: JourneysService,
    private readonly sequences: SequencesService,
    private readonly broadcasts: BroadcastsService,
    private readonly eventReminders: EventRemindersService,
    private readonly ab: AbTestService,
    private readonly experiments: AbExperimentsService,
    private readonly activity: ActivityService,
    private readonly scoring: ScoringService,
  ) {}

  onModuleInit(): void {
    this.workers.register({ name: MARKETING_QUEUE, start: () => this.start(), stop: () => this.stop() });
  }

  async start(): Promise<void> {
    if (this.worker) return;
    const connection = this.redis.options;
    this.queue = new Queue(MARKETING_QUEUE, { connection, defaultJobOptions: QUEUE_JOB_DEFAULTS });
    for (const [name, opts] of Object.entries(MARKETING_JOBS)) await this.queue.upsertJobScheduler(name, opts, { name });
    this.worker = new Worker(MARKETING_QUEUE, (job) => this.run(job.name as MarketingJobName), { connection, concurrency: 2 });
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

  /** Runs one job across all tenants. Exposed for tests. */
  async run(job: MarketingJobName, only?: string[]): Promise<void> {
    for (const tenantId of only ?? (await this.tenants())) {
      try {
        if (job === 'segment-refresh') await this.segments.refreshDue(tenantId);
        else if (job === 'journey-tick') await this.journeys.tick(tenantId);
        else if (job === 'sequence-tick') await this.sequences.tick(tenantId);
        else if (job === 'broadcast-send') { await this.broadcasts.sendTick(tenantId); await this.experiments.sendTick(tenantId); await this.eventReminders.tick(tenantId); }
        else if (job === 'ab-decide') { await this.ab.decideDue(tenantId); await this.experiments.autoSendDue(tenantId); }
        else if (job === 'activity-sync') await this.activity.syncEmailActivity(tenantId);
        else if (job === 'score-recompute') await this.scoring.recomputeDue(tenantId);
      } catch (e) {
        this.log.error(`${job} failed for tenant ${tenantId}: ${(e as Error).message}`);
      }
    }
  }
}
