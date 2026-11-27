import { Injectable, Logger } from '@nestjs/common';

export type WorkerRegistration = {
  /** Unique, e.g. 's5-workflow-runtime'. */
  name: string;
  /** Start queues, pollers and crons. Called once, in the worker process (or in the API when WORKER_INLINE=true). */
  start(): Promise<void> | void;
  /** Release everything `start` opened (BullMQ workers, timers). Called on shutdown, in reverse registration order. */
  stop(): Promise<void> | void;
};

/**
 * Where feature modules plug their background machinery in, instead of sniffing argv or starting work in
 * `onModuleInit`. Register in `onModuleInit`; `WorkersService.start()` (worker.ts / WORKER_INLINE) starts everything.
 * A worker registered after the start has happened is started immediately.
 */
@Injectable()
export class WorkerRegistry {
  private readonly log = new Logger(WorkerRegistry.name);
  private readonly entries: { reg: WorkerRegistration; started: boolean }[] = [];
  private running = false;

  register(reg: WorkerRegistration): void {
    if (this.entries.some((e) => e.reg.name === reg.name)) throw new Error(`Worker "${reg.name}" already registered`);
    const entry = { reg, started: false };
    this.entries.push(entry);
    if (this.running) void this.startOne(entry).catch((e) => this.log.error(`worker ${reg.name} failed to start: ${(e as Error).message}`));
  }

  get names(): string[] {
    return this.entries.map((e) => e.reg.name);
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Starts every registered worker (idempotent). Starts all of them, then throws if any failed. */
  async startAll(): Promise<void> {
    this.running = true;
    const results = await Promise.allSettled(this.entries.map((e) => this.startOne(e)));
    const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [`${this.entries[i]!.reg.name}: ${(r.reason as Error).message}`] : []));
    if (failed.length) throw new Error(`Workers failed to start: ${failed.join('; ')}`);
  }

  async stopAll(): Promise<void> {
    this.running = false;
    for (const e of [...this.entries].reverse()) {
      if (!e.started) continue;
      e.started = false;
      try {
        await e.reg.stop();
      } catch (err) {
        this.log.error(`worker ${e.reg.name} failed to stop: ${(err as Error).message}`);
      }
    }
  }

  private async startOne(e: { reg: WorkerRegistration; started: boolean }): Promise<void> {
    if (e.started) return;
    e.started = true;
    try {
      await e.reg.start();
    } catch (err) {
      e.started = false;
      throw err;
    }
    this.log.log(`worker started: ${e.reg.name}`);
  }
}
