import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { MaintenanceService } from '../maintenance/maintenance.service';
import { RedisService } from '../redis/redis.module';
import { OutboxDispatcher } from './dispatcher.service';
import { EventRegistry } from './event-registry';
import { WorkerRegistry } from './worker-registry';
import { EVENTS_QUEUE, type KasuwaEvent } from './events.types';
import { QUEUE_JOB_DEFAULTS } from '../queue-defaults';

export const MAINTENANCE_QUEUE = 'maintenance';

/**
 * Starts the background machinery: outbox poller, the `events` worker (runs `@OnKasuwaEvent` handlers) and the
 * `maintenance` worker with its cron (trash cleanup). Called by `worker.ts`, or by `main.ts` when WORKER_INLINE=true.
 * Feature modules add their own workers through `WorkerRegistry.register({ name, start, stop })`; `start()` runs them all.
 */
@Injectable()
export class WorkersService implements OnApplicationShutdown {
  private readonly log = new Logger(WorkersService.name);
  private workers: Worker[] = [];
  private poller?: NodeJS.Timeout;
  private maintenanceQueue?: Queue;
  private polling = false;

  constructor(
    private readonly redis: RedisService,
    private readonly dispatcher: OutboxDispatcher,
    private readonly registry: EventRegistry,
    private readonly maintenance: MaintenanceService,
    private readonly registered: WorkerRegistry,
  ) {}

  async start(opts: { pollMs?: number } = {}): Promise<void> {
    if (this.workers.length) return;
    const connection = this.redis.options;
    this.workers.push(
      new Worker(EVENTS_QUEUE, (job) => this.registry.dispatch(job.data as KasuwaEvent), { connection, concurrency: 5 }),
      new Worker(MAINTENANCE_QUEUE, async (job) => (job.name === 'trash-cleanup' ? this.maintenance.purgeTrash() : undefined), { connection, concurrency: 1 }),
    );
    for (const w of this.workers) w.on('error', (e) => this.log.error(e.message));
    this.maintenanceQueue = new Queue(MAINTENANCE_QUEUE, { connection, defaultJobOptions: QUEUE_JOB_DEFAULTS });
    await this.maintenanceQueue.upsertJobScheduler('trash-cleanup', { every: 60 * 60 * 1000 }, { name: 'trash-cleanup' });

    this.poller = setInterval(() => {
      if (this.polling) return;
      this.polling = true;
      this.dispatcher
        .dispatchPending()
        .catch((e) => this.log.error(`outbox poll failed: ${(e as Error).message}`))
        .finally(() => (this.polling = false));
    }, opts.pollMs ?? 500);
    await this.registered.startAll();
    this.log.log('workers started');
  }

  async stop(): Promise<void> {
    if (this.poller) clearInterval(this.poller);
    this.poller = undefined;
    await this.registered.stopAll();
    await Promise.allSettled(this.workers.map((w) => w.close()));
    this.workers = [];
    await this.maintenanceQueue?.close();
    await this.dispatcher.closeQueue();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.stop();
  }
}
