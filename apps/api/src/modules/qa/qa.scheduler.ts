import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { systemContext } from '../../core/request-context/request-context';
import { QaService } from './qa.service';

/** Hourly: runs every active sampling rule that has not run in the last 24 hours, per tenant. Registered with the worker. */
@Injectable()
export class QaScheduler implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(QaScheduler.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly qa: QaService, private readonly db: DbService, private readonly workers: WorkerRegistry) {}

  onModuleInit(): void {
    this.workers.register({ name: 'w46-qa-sampling', start: () => this.start(), stop: () => this.stop() });
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 60 * 60 * 1000);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async tick(): Promise<number> {
    const tenants = await rows<{ id: string }>(this.db.ownerDb, sql`select id from tenant where status = 'active'`);
    let created = 0;
    for (const t of tenants) {
      try {
        created += await this.qa.runDueRules(t.id, systemContext(t.id, { type: 'system', id: 'qa-sampling' }));
      } catch (e) {
        this.log.warn(`sampling for ${t.id} failed: ${(e as Error).message}`);
      }
    }
    return created;
  }

  onApplicationShutdown(): void {
    void this.stop();
  }
}
