import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import { RedisService } from '../../core/redis/redis.module';

export const RUNS_QUEUE = 'workflow-runs';
export const DELIVERIES_QUEUE = 'webhook-deliveries';
export const WF_MAINTENANCE_QUEUE = 'workflow-maintenance';

/** Producer side of the S5 queues. Safe to use from the HTTP process and the worker. */
@Injectable()
export class WorkflowQueues implements OnApplicationShutdown {
  private readonly queues = new Map<string, Queue>();
  constructor(private readonly redis: RedisService) {}

  queue(name: string): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: this.redis.options, defaultJobOptions: { removeOnComplete: 500, removeOnFail: 1000 } });
      q.on('error', () => undefined);
      this.queues.set(name, q);
    }
    return q;
  }

  enqueueRun(tenantId: string, runId: string, delayMs = 0): Promise<unknown> {
    return this.queue(RUNS_QUEUE).add('run', { tenantId, runId }, { delay: delayMs });
  }

  enqueueDelivery(tenantId: string, deliveryId: string, delayMs = 0): Promise<unknown> {
    return this.queue(DELIVERIES_QUEUE).add('deliver', { tenantId, deliveryId }, { delay: delayMs });
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([...this.queues.values()].map((q) => q.close()));
  }
}

/** True in the worker process (or when WORKER_INLINE is on): the one place that should consume jobs. */
export function isWorkerProcess(inline: boolean): boolean {
  return inline || /worker\.(ts|js)$/.test(process.argv[1] ?? '');
}
