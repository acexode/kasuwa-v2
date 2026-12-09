import type { DefaultJobOptions } from 'bullmq';

/**
 * Finished jobs are kept only briefly. Without this, repeatable jobs leave one
 * record per run in Redis forever and eventually exhaust its memory.
 */
export const QUEUE_JOB_DEFAULTS: DefaultJobOptions = {
  removeOnComplete: { count: 200, age: 24 * 3600 },
  removeOnFail: { count: 1000, age: 7 * 24 * 3600 },
};
