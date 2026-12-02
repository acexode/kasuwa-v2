import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { FieldEncryptionService, isCiphertext, isEncryptedField } from '../../core/crypto/field-encryption.service';
import { OutboxService } from '../../core/events/outbox.service';
import { conflict } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import { fieldColumn, jsonColumnOf, type FieldMeta, type ObjectMeta } from '../../core/metadata/metadata.types';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';

const BATCH = 200;
const ZERO = '00000000-0000-0000-0000-000000000000';

type RotationRow = { id: string; status: 'running' | 'done' | 'failed'; from_version: number; to_version: number; total: number; processed: number; error: string | null; started_at: string; finished_at: string | null };

/**
 * Rotates the workspace data key. Starting a rotation makes a new key current at once (new writes use it) while the old key
 * stays readable; a background pass then re-encrypts every encrypted value and rebuilds its blind index. Progress is stored,
 * so the page can show it and a restarted process can pick the job up again. The old key is destroyed only when every value moved.
 */
@Injectable()
export class KeyRotationService {
  private readonly log = new Logger(KeyRotationService.name);
  /** Rotations this process is working on, so a tick does not start a second loop for the same one. */
  private readonly active = new Set<string>();

  constructor(
    private readonly dbs: DbService,
    private readonly metadata: MetadataService,
    private readonly crypto: FieldEncryptionService,
    private readonly outbox: OutboxService,
  ) {}

  private present(r: RotationRow) {
    return {
      id: r.id, status: r.status, fromVersion: r.from_version, toVersion: r.to_version, total: r.total, processed: r.processed, error: r.error,
      startedAt: toIso(r.started_at), finishedAt: r.finished_at ? toIso(r.finished_at) : null,
    };
  }

  /** The key's version and last change, plus the newest rotation (running or not). */
  async status(ctx: RequestContext) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const key = await row<{ key_version: number; rotated_at: string | null; created_at: string }>(tx, sql`select key_version, rotated_at, created_at from tenant_data_key`);
      const last = await row<RotationRow>(tx, sql`select * from encryption_key_rotation order by started_at desc limit 1`);
      return {
        keyVersion: key?.key_version ?? 1,
        lastRotatedAt: key?.rotated_at ? toIso(key.rotated_at) : null,
        createdAt: key?.created_at ? toIso(key.created_at) : null,
        rotation: last ? this.present(last) : null,
      };
    });
  }

  private async encryptedFields(tenantId: string): Promise<{ obj: ObjectMeta; field: FieldMeta }[]> {
    const idx = await this.metadata.index(tenantId);
    return idx.objects.flatMap((o) => o.fields.filter((f) => f.isActive && isEncryptedField(f)).map((f) => ({ obj: o, field: f })));
  }

  private valueExpr(obj: ObjectMeta, field: FieldMeta) {
    return field.isCustom ? sql`${sql.identifier(jsonColumnOf(obj))} -> ${field.apiName}` : sql`${sql.identifier(fieldColumn(field))}`;
  }

  private async countValues(tx: Tx, obj: ObjectMeta, field: FieldMeta): Promise<number> {
    const scope = obj.storage === 'generic' ? sql`where object_id = ${obj.id} and` : sql`where`;
    return (await row<{ n: number }>(tx, sql`select count(*)::int as n from ${sql.identifier(obj.tableName)} ${scope} ${this.valueExpr(obj, field)} is not null`))?.n ?? 0;
  }

  /** Starts a rotation and returns at once; the re-encryption runs in the background. */
  async start(ctx: RequestContext) {
    const fields = await this.encryptedFields(ctx.tenantId);
    const created = await this.dbs.withTenantTx(ctx, async (tx) => {
      if (await row(tx, sql`select 1 from encryption_key_rotation where status = 'running'`)) throw conflict('A key rotation is already running');
      let total = 0;
      for (const f of fields) total += await this.countValues(tx, f.obj, f.field);
      const to = await this.crypto.startRotation(tx, ctx.tenantId);
      const r = await row<RotationRow>(tx, sql`insert into encryption_key_rotation (tenant_id, from_version, to_version, total, started_by) values (${ctx.tenantId}, ${to - 1}, ${to}, ${total}, ${ctx.memberId}) returning *`);
      await this.outbox.emit(tx, ctx, { type: 'config.encryption_key_rotated', payload: { fromVersion: to - 1, toVersion: to, total } });
      return r!;
    });
    this.launch(ctx.tenantId, created.id);
    return this.present(created);
  }

  private launch(tenantId: string, id: string): void {
    if (this.active.has(id)) return;
    this.active.add(id);
    void this.process(tenantId, id)
      .catch(async (e: Error) => {
        this.log.error(`key rotation ${id} failed: ${e.message}`);
        await this.dbs.withTenantTx(systemContext(tenantId), (tx) => tx.execute(sql`update encryption_key_rotation set status = 'failed', error = ${e.message.slice(0, 500)}, finished_at = now() where id = ${id}`)).catch(() => undefined);
      })
      .finally(() => this.active.delete(id));
  }

  /** Picks up rotations that were running when a process stopped. Called from a schedule. */
  async resumeInterrupted(): Promise<number> {
    const tenants = await rows<{ id: string }>(this.dbs.ownerDb, sql`select id from tenant where status = 'active'`);
    let n = 0;
    for (const t of tenants) {
      const open = await this.dbs.withTenantTx(systemContext(t.id), (tx) => rows<{ id: string }>(tx, sql`select id from encryption_key_rotation where status = 'running'`));
      for (const r of open) {
        if (this.active.has(r.id)) continue;
        this.launch(t.id, r.id);
        n++;
      }
    }
    return n;
  }

  /** The whole pass, resumable: a value already under the current key is skipped, so running it twice is harmless. */
  async process(tenantId: string, id: string): Promise<void> {
    const ctx = systemContext(tenantId);
    const fields = await this.encryptedFields(tenantId);
    let processed = 0;
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update encryption_key_rotation set processed = 0, error = null where id = ${id}`));
    for (const { obj, field } of fields) {
      const table = sql.identifier(obj.tableName);
      const col = sql.identifier(fieldColumn(field));
      const jcol = jsonColumnOf(obj);
      const scope = obj.storage === 'generic' ? sql`and object_id = ${obj.id}` : sql``;
      let last = ZERO;
      for (;;) {
        const n = await this.dbs.withTenantTx(ctx, async (tx) => {
          const batch = await rows<{ id: string; v: unknown }>(tx, sql`select id, ${this.valueExpr(obj, field)} as v from ${table} where id > ${last}::uuid ${scope} and ${this.valueExpr(obj, field)} is not null order by id limit ${BATCH}`);
          for (const r of batch) {
            last = r.id;
            if (!isCiphertext(r.v)) continue; // written before encryption was switched on; nothing to move
            const moved = await this.crypto.rekeyValue(tx, tenantId, obj.apiName, field.apiName, r.v);
            if (!moved) continue;
            if (field.isCustom) {
              await tx.execute(sql`update ${table} set ${sql.identifier(jcol)} = jsonb_set(${sql.identifier(jcol)}, ${sql.raw(`'{${field.apiName.replace(/[^A-Za-z0-9_]/g, '')}}'`)}, ${JSON.stringify(moved.ciphertext)}::jsonb) where id = ${r.id}`);
            } else if (field.type === 'TEXT') {
              await tx.execute(sql`update ${table} set ${col} = ${moved.ciphertext} where id = ${r.id}`);
            } else {
              await tx.execute(sql`update ${table} set ${col} = ${JSON.stringify(moved.ciphertext)}::jsonb where id = ${r.id}`);
            }
            await this.crypto.setIndex(tx, tenantId, obj.apiName, field.apiName, r.id, field.type, moved.plain);
          }
          processed += batch.length;
          await tx.execute(sql`update encryption_key_rotation set processed = ${processed} where id = ${id}`);
          return batch.length;
        });
        if (n < BATCH) break;
      }
    }
    await this.dbs.withTenantTx(ctx, async (tx) => {
      await this.crypto.finishRotation(tx, tenantId);
      await tx.execute(sql`update encryption_key_rotation set status = 'done', processed = greatest(processed, total), finished_at = now() where id = ${id}`);
    });
  }
}
