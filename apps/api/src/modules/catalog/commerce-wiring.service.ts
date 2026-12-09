import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, rows } from '../../core/db/db.service';
import { MetadataService } from '../../core/metadata/metadata.service';
import type { KasuwaEvent } from '../../core/events/events.types';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext } from '../../core/request-context/request-context';
import { BillingService } from '../billing-docs/billing.service';
import { PaymentsService } from '../payments/payments.service';
import { QuotesService } from '../quotes/quotes.service';
import { registerTimelineActivityType } from '../timeline/timeline.registry';
import type { TriggerDefinition } from '../workflows/engine/registry';
import { RunEngineService } from '../workflows/run-engine.service';
import { QUEUE_JOB_DEFAULTS } from '../../core/queue-defaults';

export const COMMERCE_QUEUE = 'w42-commerce';
export const COMMERCE_SCHEDULES = {
  /** Open quotes past their expiry date lapse. */
  'quotes-expire': { pattern: '15 1 * * *' },
  /** Subscriptions whose bill date has arrived get their next invoice. */
  'subscriptions-bill': { pattern: '30 2 * * *' },
} as const;
export type CommerceJob = keyof typeof COMMERCE_SCHEDULES;

const eventTrigger = (type: string, eventType: string, extra?: (s: Record<string, unknown>, p: Record<string, unknown>) => boolean): TriggerDefinition => ({
  type,
  eventTypes: [eventType],
  matches: (s, e) => e.type === eventType && (extra ? extra(s, e.payload) : true),
  buildPayload: (e) => ({ id: e.recordId, ...e.payload }),
});

/** Workflow triggers and actions, timeline types, approval outcomes and the nightly billing jobs. */
@Injectable()
export class CommerceWiringService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('CommerceWiring');
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    private readonly engine: RunEngineService,
    private readonly payments: PaymentsService,
    private readonly quotes: QuotesService,
    private readonly billing: BillingService,
    private readonly workers: WorkerRegistry,
    private readonly redis: RedisService,
    private readonly db: DbService,
    private readonly metadata: MetadataService,
  ) {}

  onModuleInit(): void {
    this.engine.triggers.register(eventTrigger('ext.payment_received', 'payment.received', (s, p) => (typeof s.provider !== 'string' || s.provider === p.provider)));
    this.engine.triggers.register(eventTrigger('ext.invoice_issued', 'invoice.issued'));
    this.engine.triggers.register(eventTrigger('ext.quote_accepted', 'quote.accepted'));
    const Settings = z.object({ invoiceId: z.string().uuid(), amountMinor: z.string().regex(/^\d+$/).optional(), provider: z.enum(['log', 'paystack', 'flutterwave']).optional(), email: z.string().email().optional() });
    this.engine.actions.register({
      type: 'ext.send_payment_link',
      settings: Settings,
      run: async (raw, a) => {
        const s = Settings.parse(raw);
        const link = await this.payments.createLink(systemContext(a.tenantId, { type: 'workflow', id: a.workflowId }), { ...s, invoiceId: s.invoiceId });
        return { kind: 'ok', output: { linkId: link.id, url: link.url, reference: link.reference } };
      },
    });
    for (const [name, label, icon] of [
      ['quote.created', 'Quote created', 'file-text'], ['quote.in-review', 'Quote in review', 'stamp'], ['quote.approved', 'Quote approved', 'check'], ['quote.sent', 'Quote sent', 'send'],
      ['quote.accepted', 'Quote accepted', 'check-circle'], ['quote.rejected', 'Quote rejected', 'x-circle'], ['quote.expired', 'Quote expired', 'clock'], ['quote.draft', 'Quote returned to draft', 'undo'],
      ['order.created', 'Order created', 'clipboard-list'], ['invoice.created', 'Invoice created', 'file-spreadsheet'], ['invoice.issued', 'Invoice issued', 'file-spreadsheet'],
      ['invoice.void', 'Invoice voided', 'ban'], ['invoice.einvoice', 'E-invoice submitted', 'shield-check'], ['invoice.credit-note-created', 'Credit note created', 'file-minus'],
      ['payment.received', 'Payment received', 'banknote'], ['payment-link.created', 'Payment link created', 'link'],
    ] as const) registerTimelineActivityType({ name, label, icon });
    this.workers.register({ name: 'w42-commerce', start: () => this.start(), stop: () => this.stop() });
  }

  /**
   * Tenants created before this module existed have no commerce objects. Standard-object sync is an idempotent upsert, so
   * bring such tenants up to date at boot; failures are logged and never stop the app.
   */
  onApplicationBootstrap(): void {
    // Background and skipped under tests: test databases hold many hand-made tenants, and syncing them all would stall every app boot.
    if (process.env.VITEST) return;
    void this.syncMissingTenants();
  }

  async syncMissingTenants(): Promise<void> {
    try {
      const missing = await rows<{ id: string }>(this.db.ownerDb, sql`select t.id from tenant t where t.status = 'active'
        and not exists (select 1 from object_metadata o where o.tenant_id = t.id and o.api_name = 'quote')`);
      for (const t of missing) {
        await this.db.withTenantTx(systemContext(t.id), (tx) => this.metadata.syncStandardObjects(tx, t.id)).catch((e: Error) => this.log.error(`commerce object sync failed for tenant ${t.id}: ${e.message}`));
      }
    } catch (e) {
      this.log.error(`commerce object sync skipped: ${(e as Error).message}`);
    }
  }

  /** Approval outcomes from S5 decide the quote. */
  @OnKasuwaEvent(['approval.approved', 'approval.rejected'], { object: 'quote' })
  async onApproval(event: KasuwaEvent): Promise<void> {
    if (!event.recordId) return;
    await this.quotes.applyApproval(event.tenantId, event.recordId, event.type === 'approval.approved');
  }

  async start(): Promise<void> {
    if (this.worker) return;
    const connection = this.redis.options;
    this.queue = new Queue(COMMERCE_QUEUE, { connection, defaultJobOptions: QUEUE_JOB_DEFAULTS });
    for (const [name, opts] of Object.entries(COMMERCE_SCHEDULES)) await this.queue.upsertJobScheduler(name, opts, { name });
    this.worker = new Worker(COMMERCE_QUEUE, (job) => this.run(job.name as CommerceJob).then(() => undefined), { connection, concurrency: 1 });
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

  /** Runs one job for every active tenant. One tenant failing never stops the others. */
  async run(name: CommerceJob): Promise<number> {
    const tenants = await rows<{ id: string }>(this.db.ownerDb, sql`select id from tenant where status = 'active'`);
    let total = 0;
    for (const t of tenants) {
      try {
        total += name === 'quotes-expire' ? await this.quotes.expireDue(t.id) : (await this.billing.runDueSubscriptions(t.id)).invoiced;
      } catch (e) {
        this.log.error(`${name} failed for tenant ${t.id}: ${(e as Error).message}`);
      }
    }
    return total;
  }

}
