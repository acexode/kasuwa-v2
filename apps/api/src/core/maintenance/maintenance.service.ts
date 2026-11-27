import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../db/db.service';
import { OutboxService } from '../events/outbox.service';
import { MetadataService } from '../metadata/metadata.service';
import { systemContext } from '../request-context/request-context';

export const DEFAULT_TRASH_RETENTION_DAYS = 14;

@Injectable()
export class MaintenanceService {
  private readonly log = new Logger(MaintenanceService.name);

  constructor(
    private readonly dbs: DbService,
    private readonly metadata: MetadataService,
    private readonly outbox: OutboxService,
  ) {}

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
          const gone = await rows<{ id: string; programme_id: string | null }>(
            tx,
            sql`delete from ${sql.identifier(obj.tableName)} where ${scope} deleted_at is not null
                and deleted_at < now() - make_interval(days => ${retention}) returning id, programme_id`,
          );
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
