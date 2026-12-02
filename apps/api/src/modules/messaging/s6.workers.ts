import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import { WorkerRegistry } from '../../core/events/worker-registry';
import type { KasuwaEvent, RecordUpdatedPayload } from '../../core/events/events.types';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext } from '../../core/request-context/request-context';
import { CalendarService } from '../calendar/calendar.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { ComposerService } from './composer.service';
import { ParticipantService } from './participants.service';
import { PushService } from './push.service';
import { SendingDomainsService } from './sending-domains/sending-domains.service';
import { SyncService } from './sync/sync.service';
import { QUEUE_JOB_DEFAULTS } from '../../core/queue-defaults';

export const MAIL_QUEUE = 's6-mail';

/** Repeatable jobs: every job loops over active tenants, so one tenant's failure never blocks the others. */
export const MAIL_JOBS = {
  'mail-sync': { every: 2 * 60_000 },
  'calendar-sync': { every: 5 * 60_000 },
  'scheduled-send': { every: 60_000 },
  'campaign-send': { every: 60_000 },
  'domain-verify': { every: 15 * 60_000 },
  'push-renew': { every: 60 * 60_000 },
} as const;
export type MailJobName = keyof typeof MAIL_JOBS;

@Injectable()
export class S6Workers implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('S6Workers');
  private worker?: Worker;
  private queue?: Queue;

  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    private readonly sync: SyncService,
    private readonly calendar: CalendarService,
    private readonly composer: ComposerService,
    private readonly campaigns: CampaignsService,
    private readonly domains: SendingDomainsService,
    private readonly push: PushService,
    private readonly participants: ParticipantService,
    private readonly workers: WorkerRegistry,
  ) {}

  /** Registered with core's `WorkerRegistry`: runs in the worker process, or in the API when WORKER_INLINE is set. */
  onModuleInit(): void {
    this.workers.register({ name: 's6-mail', start: () => this.start(), stop: () => this.stop() });
  }

  async start(): Promise<void> {
    if (this.worker) return;
    const connection = this.redis.options;
    this.queue = new Queue(MAIL_QUEUE, { connection, defaultJobOptions: QUEUE_JOB_DEFAULTS });
    for (const [name, opts] of Object.entries(MAIL_JOBS)) await this.queue.upsertJobScheduler(name, opts, { name });
    this.worker = new Worker(MAIL_QUEUE, (job) => this.run(job.name as MailJobName), { connection, concurrency: 2 });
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

  /** Runs one job across all tenants. Exposed for tests and manual triggering. */
  async run(job: MailJobName): Promise<void> {
    for (const tenantId of await this.tenants()) {
      try {
        if (job === 'mail-sync') await this.sync.tick(tenantId);
        else if (job === 'calendar-sync') await this.calendar.tick(tenantId);
        else if (job === 'scheduled-send') await this.composer.dispatchDue(tenantId);
        else if (job === 'campaign-send') await this.campaigns.sendTick(tenantId);
        else if (job === 'domain-verify') await this.domains.verifyPending(tenantId);
        else if (job === 'push-renew') await this.push.renewDue(tenantId);
      } catch (e) {
        this.log.error(`${job} failed for tenant ${tenantId}: ${(e as Error).message}`);
      }
    }
  }

  /** A person's emails changed: re-link historical participants and timeline links. */
  @OnKasuwaEvent('record.updated', { object: 'person' })
  async onPersonUpdated(event: KasuwaEvent<RecordUpdatedPayload>): Promise<void> {
    if (!event.recordId || !event.payload.changedFields.includes('emails')) return;
    await this.db.withTenantTx(systemContext(event.tenantId), (tx) => this.participants.rematchPerson(tx, event.tenantId, event.recordId!));
  }
}
