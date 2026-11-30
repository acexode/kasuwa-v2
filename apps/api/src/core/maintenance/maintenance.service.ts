import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows, type Tx } from '../db/db.service';
import { OutboxService } from '../events/outbox.service';
import { RecordLinksService } from '../records/record-links.service';
import { MetadataService } from '../metadata/metadata.service';
import { systemContext } from '../request-context/request-context';

export const DEFAULT_TRASH_RETENTION_DAYS = 14;

/** Returns true to keep a trashed record (legal hold). Registered by feature modules. */
export type PurgeGuard = (tx: Tx, object: string, id: string, programmeId: string | null) => Promise<boolean>;

@Injectable()
export class MaintenanceService {
  private readonly log = new Logger(MaintenanceService.name);
  private readonly guards: PurgeGuard[] = [];

  constructor(
    private readonly dbs: DbService,
    private readonly metadata: MetadataService,
    private readonly outbox: OutboxService,
    private readonly links: RecordLinksService,
  ) {}

  addPurgeGuard(guard: PurgeGuard): void {
    this.guards.push(guard);
  }

  /**
   * Permanently deletes trashed records older than `tenant.settings.trashRetentionDays` (default 14) and
   * emits `record.destroyed` for each. Also drops expired idempotency keys. Returns the number of purged records.
   */
  async purgeTrash(opts: { tenantId?: string } = {}): Promise<number> {
    const tenants = await rows<{ id: string; settings: { trashRetentionDays?: number } | null }>(
      this.dbs.db,
      opts.tenantId ? sql`select id, settings from tenant where id = ${opts.tenantId}` : sql`select id, settings from tenant where status = 'active'`,
    );
    let total = 0;
    for (const t of tenants) {
      const days = Number(t.settings?.trashRetentionDays ?? DEFAULT_TRASH_RETENTION_DAYS);
      const retention = Number.isFinite(days) && days >= 0 ? days : DEFAULT_TRASH_RETENTION_DAYS;
      const ctx = systemContext(t.id);
      total += await this.dbs.withTenantTx(ctx, async (tx) => {
        const idx = await this.metadata.index(t.id, tx);
        let purged = 0;
        for (const obj of idx.objects) {
          const scope = obj.storage === 'generic' ? sql`object_id = ${obj.id} and` : sql``;
          let gone: { id: string; programme_id: string | null }[];
          if (this.guards.length === 0) {
            gone = await rows<{ id: string; programme_id: string | null }>(
              tx,
              sql`delete from ${sql.identifier(obj.tableName)} where ${scope} deleted_at is not null
                  and deleted_at < now() - make_interval(days => ${retention}) returning id, programme_id`,
            );
          } else {
            const due = await rows<{ id: string; programme_id: string | null }>(
              tx,
              sql`select id, programme_id from ${sql.identifier(obj.tableName)} where ${scope} deleted_at is not null
                  and deleted_at < now() - make_interval(days => ${retention})`,
            );
            gone = [];
            for (const d of due) {
              let keep = false;
              for (const g of this.guards) keep ||= await g(tx, obj.apiName, d.id, d.programme_id);
              if (keep) continue;
              await tx.execute(sql`delete from ${sql.identifier(obj.tableName)} where id = ${d.id}`);
              gone.push(d);
            }
          }
          await this.links.cleanupDestroyed(tx, ctx, obj.apiName, gone.map((g) => g.id));
          for (const g of gone) {
            await this.outbox.emit(tx, ctx, { type: 'record.destroyed', object: obj.apiName, recordId: g.id, payload: { record: { id: g.id }, programmeId: g.programme_id, purged: true } });
          }
          purged += gone.length;
        }
        await tx.execute(sql`delete from idempotency_key where created_at < now() - interval '24 hours'`);
        return purged;
      });
    }
    if (total) this.log.log(`purged ${total} trashed record(s)`);
    return total;
  }
}
