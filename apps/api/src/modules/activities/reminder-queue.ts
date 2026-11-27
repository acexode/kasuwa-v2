import { Queue, Worker } from 'bullmq';
import type { ReminderScheduler, TasksService } from './tasks.service';

export const REMINDER_QUEUE = 'task-reminders';

/** Delayed BullMQ job per reminder; the job id makes scheduling idempotent and cancellation exact. */
export class BullReminderScheduler implements ReminderScheduler {
  private readonly queue: Queue;
  constructor(redisUrl: string) {
    this.queue = new Queue(REMINDER_QUEUE, { connection: { url: redisUrl, maxRetriesPerRequest: null } });
  }
  private jobId(reminderId: string): string {
    return `reminder-${reminderId}`;
  }
  async schedule(tenantId: string, reminderId: string, at: Date): Promise<void> {
    await this.queue.add('fire', { tenantId, reminderId }, {
      jobId: this.jobId(reminderId),
      delay: Math.max(0, at.getTime() - Date.now()),
      removeOnComplete: true,
      removeOnFail: 100,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
    });
  }
  async cancel(_tenantId: string, reminderId: string): Promise<void> {
    await (await this.queue.getJob(this.jobId(reminderId)))?.remove().catch(() => undefined);
  }
  async close(): Promise<void> {
    await this.queue.close();
  }
}

/** Run in `worker.ts`: consumes due reminders. */
export function startReminderWorker(redisUrl: string, tasks: TasksService): Worker {
  return new Worker(
    REMINDER_QUEUE,
    async (job) => {
      const { tenantId, reminderId } = job.data as { tenantId: string; reminderId: string };
      await tasks.fireReminder(tenantId, reminderId);
    },
    { connection: { url: redisUrl, maxRetriesPerRequest: null }, concurrency: 5 },
  );
}
