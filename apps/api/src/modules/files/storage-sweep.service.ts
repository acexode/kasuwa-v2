import { Inject, Injectable, Logger, OnApplicationShutdown, Optional } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../core/events/events.types';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext } from '../../core/request-context/request-context';
import { STORAGE_DRIVER, type StorageDriver } from './storage';
import { QUEUE_JOB_DEFAULTS } from '../../core/queue-defaults';

export const STORAGE_SWEEP_QUEUE = 'w8b-storage-sweep';
export const DEFAULT_GRACE_HOURS = 24;
const MAX_BACKOFF_MINUTES = 24 * 60;
const BATCH = 200;

export type SweptFile = { id: string; name: string; storageKey: string; originObject: string | null; originId: string | null; attachmentId: string | null };
/** Returns true when the file (or the record it belonged to) is under legal hold. Registered by the compliance module. */
export type FileHoldGuard = (tx: Tx, file: SweptFile) => Promise<boolean>;

export type SweepResult = { deleted: number; kept: number; held: number; failed: number; bytesFreed: number };
const empty = (): SweepResult => ({ deleted: 0, kept: 0, held: 0, failed: 0, bytesFreed: 0 });
function add(a: SweepResult, b: SweepResult): void {
  a.deleted += b.deleted; a.kept += b.kept; a.held += b.held; a.failed += b.failed; a.bytesFreed += b.bytesFreed;
}

type Candidate = { id: string; name: string; storage_key: string; size: string; attachment_id: string | null; origin_object: string | null; origin_id: string | null; purge_attempts: number };

/**
 * Physically deletes blobs of `stored_file` rows that were marked deleted. Always runs after the delete committed
 * (never inside the destroy transaction): an hourly sweep over every tenant, plus a delayed per-tenant job queued when
 * a record is destroyed. Rows are kept (with `purged_at`) so the job is idempotent and the history stays auditable.
 */
@Injectable()
export class StorageSweepService implements OnApplicationShutdown {
  private readonly log = new Logger(StorageSweepService.name);
  private readonly guards: FileHoldGuard[] = [];
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    private readonly dbs: DbService,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly workers?: WorkerRegistry,
  ) {
    this.workers?.register({ name: 'w8b-storage-sweep', start: () => this.start(), stop: () => this.stop() });
  }

  /** Hours a deleted file stays recoverable (env STORAGE_SWEEP_GRACE_HOURS, default 24). */
  get graceHours(): number {
    const raw = process.env.STORAGE_SWEEP_GRACE_HOURS;
    const v = raw === undefined || raw === '' ? NaN : Number(raw);
    return Number.isFinite(v) && v >= 0 ? v : DEFAULT_GRACE_HOURS;
  }

  addHoldGuard(g: FileHoldGuard): void {
    this.guards.push(g);
  }

  // ---- scheduling ---------------------------------------------------------------------

  start(): void {
    if (!this.redis || this.worker) return;
    const connection = this.redis.options;
    this.queue = new Queue(STORAGE_SWEEP_QUEUE, { connection, defaultJobOptions: QUEUE_JOB_DEFAULTS });
    this.worker = new Worker(STORAGE_SWEEP_QUEUE, async (job) => {
      if (job.name === 'sweep-tenant') await this.sweepTenant((job.data as { tenantId: string }).tenantId);
      else await this.sweepAll();
    }, { connection, concurrency: 1 });
    this.worker.on('error', (e) => this.log.error(e.message));
    void this.queue.upsertJobScheduler('storage-sweep', { every: 60 * 60 * 1000 }, { name: 'sweep-all' }).catch((e) => this.log.error((e as Error).message));
  }

  async stop(): Promise<void> {
    const w = this.worker;
    const q = this.queue;
    this.worker = undefined;
    this.queue = undefined;
    await w?.close();
    await q?.close();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.stop();
  }

  /** Post-commit hook: the outbox dispatches `record.destroyed` after the destroy transaction committed. */
  @OnKasuwaEvent('record.destroyed')
  async onDestroyed(event: KasuwaEvent): Promise<void> {
    if (!this.queue) return;
    // One delayed job per tenant per hour; it fires once the grace period has passed.
    const bucket = Math.floor(Date.now() / 3_600_000);
    await this.queue.add('sweep-tenant', { tenantId: event.tenantId }, {
      jobId: `sweep-${event.tenantId}-${bucket}`, delay: Math.round(this.graceHours * 3_600_000) + 60_000, removeOnComplete: 50, removeOnFail: 100,
    });
  }

  // ---- the sweep ----------------------------------------------------------------------

  async sweepAll(opts: { graceHours?: number } = {}): Promise<SweepResult & { tenants: number }> {
    const tenants = await rows<{ id: string }>(this.dbs.db, sql`select id from tenant where status = 'active'`);
    const total = empty();
    for (const t of tenants) {
      try {
        add(total, await this.sweepTenant(t.id, opts));
      } catch (e) {
        this.log.error(`storage sweep failed for tenant ${t.id}: ${(e as Error).message}`);
      }
    }
    return { ...total, tenants: tenants.length };
  }

  async sweepTenant(tenantId: string, opts: { graceHours?: number } = {}): Promise<SweepResult> {
    const grace = opts.graceHours ?? this.graceHours;
    const ctx = systemContext(tenantId);
    const due = await this.dbs.withTenantTx(ctx, (tx) => rows<Candidate>(tx, sql`
      select id, name, storage_key, size, attachment_id, origin_object, origin_id, purge_attempts from stored_file
      where deleted_at is not null and purged_at is null
        and (purge_now or deleted_at <= now() - make_interval(secs => ${Math.round(grace * 3600)}))
        and (purge_next_at is null or purge_next_at <= now())
      order by deleted_at limit ${BATCH}`));
    const out = empty();
    for (const c of due) {
      try {
        add(out, await this.dbs.withTenantTx(ctx, (tx) => this.purgeOne(tx, c.id)));
      } catch (e) {
        // The blob delete failed and the transaction rolled back: record the failure on its own.
        out.failed++;
        await this.recordFailure(tenantId, c, e as Error);
      }
    }
    return out;
  }

  /** Immediate purge of one file (explicit removal, erasure). Holds and shared keys still apply; failures are retried by the sweep. */
  async purgeNow(tenantId: string, fileId: string): Promise<SweepResult> {
    try {
      return await this.dbs.withTenantTx(systemContext(tenantId), (tx) => this.purgeOne(tx, fileId));
    } catch (e) {
      await this.recordFailure(tenantId, { id: fileId, purge_attempts: 0 }, e as Error);
      return { ...empty(), failed: 1 };
    }
  }

  private async purgeOne(tx: Tx, id: string): Promise<SweepResult> {
    const out = empty();
    // Lock so two sweepers never handle the same file.
    const f = await row<Candidate>(tx, sql`select * from stored_file where id = ${id} and deleted_at is not null and purged_at is null for update skip locked`);
    if (!f) return out;
    if (await this.isHeld(tx, this.toSwept(f))) {
      await tx.execute(sql`update stored_file set purge_error = 'legal_hold', purge_next_at = now() + interval '1 day' where id = ${id}`);
      out.held++;
      return out;
    }
    // Another row on the same key that is live (or deleted but held) still needs the bytes.
    const siblings = await rows<Candidate & { deleted_at: string | null }>(tx, sql`
      select * from stored_file where storage_key = ${f.storage_key} and id <> ${id} and purged_at is null`);
    let needed = false;
    for (const s of siblings) needed ||= s.deleted_at === null || (await this.isHeld(tx, this.toSwept(s)));
    if (needed) {
      await tx.execute(sql`update stored_file set purged_at = now(), purge_error = 'shared_key_kept', purge_next_at = null where id = ${id}`);
      out.kept++;
      return out;
    }
    await this.storage.delete(f.storage_key); // a missing blob is not an error for any driver
    await tx.execute(sql`update stored_file set purged_at = now(), purge_error = null, purge_next_at = null
      where storage_key = ${f.storage_key} and deleted_at is not null and purged_at is null`);
    out.deleted++;
    out.bytesFreed += Number(f.size);
    return out;
  }

  private toSwept(c: Candidate): SweptFile {
    return { id: c.id, name: c.name, storageKey: c.storage_key, originObject: c.origin_object, originId: c.origin_id, attachmentId: c.attachment_id };
  }

  private async isHeld(tx: Tx, f: SweptFile): Promise<boolean> {
    for (const g of this.guards) if (await g(tx, f)) return true;
    return false;
  }

  /** Exponential backoff (1, 2, 4 ... minutes, capped at a day). */
  private async recordFailure(tenantId: string, c: Pick<Candidate, 'id' | 'purge_attempts'>, err: Error): Promise<void> {
    const minutes = Math.min(2 ** c.purge_attempts, MAX_BACKOFF_MINUTES);
    this.log.warn(`could not delete blob of file ${c.id}: ${err.message}`);
    await this.dbs.withTenantTx(systemContext(tenantId), (tx) => tx.execute(sql`
      update stored_file set purge_attempts = purge_attempts + 1, purge_error = ${err.message.slice(0, 500)},
        purge_next_at = now() + make_interval(mins => ${minutes}) where id = ${c.id} and purged_at is null`)).catch(() => undefined);
  }
}
