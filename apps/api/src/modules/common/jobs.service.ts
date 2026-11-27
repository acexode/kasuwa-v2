import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Queue, Worker, type Job } from 'bullmq';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { RedisService } from '../../core/redis/redis.module';

export const S2_QUEUE = 's2-jobs';
export type JobHandler = (data: Record<string, unknown>, job: Job) => Promise<void>;

/**
 * BullMQ plumbing for S2's long-running work (exports, imports, scheduled delivery).
 * Feature services call `register()` in their constructor. The consumer is registered with core's `WorkerRegistry`,
 * so it runs in the worker process (or in the API when `WORKER_INLINE=true`) and nowhere else.
 */
@Injectable()
export class JobsService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(JobsService.name);
  private readonly handlers = new Map<string, JobHandler>();
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    private readonly redis: RedisService,
    private readonly workers: WorkerRegistry,
  ) {}

  onModuleInit(): void {
    this.workers.register({ name: 's2-jobs', start: () => this.startWorkers(), stop: () => this.stopWorkers() });
  }

  register(name: string, handler: JobHandler): void {
    this.handlers.set(name, handler);
  }

  private getQueue(): Queue {
    this.queue ??= new Queue(S2_QUEUE, { connection: this.redis.options });
    return this.queue;
  }

  async enqueue(name: string, data: Record<string, unknown>, opts: { jobId?: string } = {}): Promise<void> {
    await this.getQueue().add(name, data, { jobId: opts.jobId, attempts: 3, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 100, removeOnFail: 500 });
  }

  /** Repeatable job with a cron pattern and time zone (scheduled report delivery). */
  async upsertScheduler(id: string, pattern: string, tz: string, name: string, data: Record<string, unknown>): Promise<void> {
    await this.getQueue().upsertJobScheduler(id, { pattern, tz }, { name, data });
  }

  async removeScheduler(id: string): Promise<void> {
    await this.getQueue().removeJobScheduler(id);
  }

  startWorkers(): void {
    if (this.worker) return;
    this.worker = new Worker(
      S2_QUEUE,
      async (job) => {
        const h = this.handlers.get(job.name);
        if (!h) throw new Error(`No handler for job "${job.name}"`);
        await h(job.data as Record<string, unknown>, job);
      },
      { connection: this.redis.options, concurrency: 2 },
    );
    this.worker.on('error', (e) => this.log.error(e.message));
    this.worker.on('failed', (job, e) => this.log.warn(`job ${job?.name} failed: ${e.message}`));
  }

  async stopWorkers(): Promise<void> {
    const w = this.worker;
    this.worker = undefined;
    await w?.close();
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.stopWorkers(), this.queue?.close()]);
  }
}
