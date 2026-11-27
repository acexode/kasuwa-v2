import { Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DbService, rows, type Tx } from '../../core/db/db.service';
import { ENCRYPTABLE_TYPES, FieldEncryptionService, isCiphertext, isEncryptedField } from '../../core/crypto/field-encryption.service';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, conflict, notFound } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import { fieldColumn, jsonColumnOf, type FieldMeta, type ObjectMeta } from '../../core/metadata/metadata.types';
import type { RequestContext } from '../../core/request-context/request-context';

const BATCH = 200;

/**
 * Admin toggle for field-level encryption. Flipping the flag re-writes every stored value of that field (encrypt or
 * decrypt) and rebuilds the blind index inside one transaction, so the flag and the data never disagree.
 */
@Injectable()
export class FieldEncryptionAdminService {
  constructor(
    private readonly dbs: DbService,
    private readonly metadata: MetadataService,
    private readonly crypto: FieldEncryptionService,
    private readonly outbox: OutboxService,
  ) {}

  async list(ctx: RequestContext) {
    const idx = await this.metadata.index(ctx.tenantId);
    return idx.objects.flatMap((o) =>
      o.fields.filter((f) => f.isActive && ENCRYPTABLE_TYPES.includes(f.type) && !f.isSystem && !f.settings.autoNumber).map((f) => ({
        object: o.apiName, objectLabel: o.labelSingular, field: f.apiName, label: f.label, type: f.type, encrypted: isEncryptedField(f),
      })),
    );
  }

  async setEncrypted(ctx: RequestContext, object: string, fieldApi: string, encrypted: boolean) {
    const idx = await this.metadata.index(ctx.tenantId);
    const obj = idx.object(object);
    const field = obj?.fields.find((f) => f.apiName === fieldApi && f.isActive);
    if (!obj || !field) throw notFound('Field not found');
    if (!ENCRYPTABLE_TYPES.includes(field.type)) throw badRequest(`Only ${ENCRYPTABLE_TYPES.join(', ')} fields can be encrypted`);
    if (field.isSystem) throw badRequest('System fields cannot be encrypted');
    if (encrypted && field.isUnique) throw conflict('A unique field cannot be encrypted (uniqueness cannot be enforced on ciphertext)');
    if (encrypted && field.settings.autoNumber) throw conflict('An auto-number field cannot be encrypted');
    if (encrypted === isEncryptedField(field)) return { object, field: fieldApi, encrypted, rewritten: 0 };

    const rewritten = await this.dbs.withTenantTx(ctx, async (tx) => {
      const n = await this.rewrite(tx, ctx.tenantId, obj, field, encrypted);
      await tx.execute(sql`update field_metadata set settings = jsonb_set(settings, '{encrypted}', ${JSON.stringify(encrypted)}::jsonb, true), updated_at = now() where id = ${field.id}`);
      if (!encrypted) await this.crypto.clearField(tx, ctx.tenantId, obj.apiName, field.apiName);
      await this.outbox.emit(tx, ctx, { type: 'config.field_encryption_changed', object, payload: { field: fieldApi, encrypted, rewritten: n } });
      return n;
    });
    await this.metadata.invalidate(ctx.tenantId);
    return { object, field: fieldApi, encrypted, rewritten };
  }

  private async rewrite(tx: Tx, tenantId: string, obj: ObjectMeta, field: FieldMeta, toEncrypted: boolean): Promise<number> {
    const jcol = jsonColumnOf(obj);
    const table = sql.identifier(obj.tableName);
    const col = sql.identifier(fieldColumn(field));
    const valueExpr: SQL = field.isCustom ? sql`${sql.identifier(jcol)} -> ${field.apiName}` : sql`${col}`;
    const scope = obj.storage === 'generic' ? sql`and object_id = ${obj.id}` : sql``;
    let last = '00000000-0000-0000-0000-000000000000';
    let count = 0;
    for (;;) {
      const batch = await rows<{ id: string; v: unknown }>(
        tx,
        sql`select id, ${valueExpr} as v from ${table} where id > ${last}::uuid ${scope} and ${valueExpr} is not null order by id limit ${BATCH}`,
      );
      if (!batch.length) break;
      for (const r of batch) {
        last = r.id;
        if (toEncrypted === isCiphertext(r.v)) continue; // already in the target form
        const next = toEncrypted
          ? await this.crypto.encryptValue(tx, tenantId, obj.apiName, field.apiName, r.v)
          : await this.crypto.decryptValue(tx, tenantId, obj.apiName, field.apiName, r.v as string);
        if (field.isCustom) {
          await tx.execute(sql`update ${table} set ${sql.identifier(jcol)} = jsonb_set(${sql.identifier(jcol)}, ${sql.raw(`'{${field.apiName.replace(/[^A-Za-z0-9_]/g, '')}}'`)}, ${JSON.stringify(next)}::jsonb) where id = ${r.id}`);
        } else if (field.type === 'TEXT') {
          await tx.execute(sql`update ${table} set ${col} = ${next as string} where id = ${r.id}`);
        } else {
          await tx.execute(sql`update ${table} set ${col} = ${JSON.stringify(next)}::jsonb where id = ${r.id}`);
        }
        if (toEncrypted) {
          const plain = r.v;
          await this.crypto.setIndex(tx, tenantId, obj.apiName, field.apiName, r.id, field.type, plain);
        }
        count++;
      }
    }
    return count;
  }
}
