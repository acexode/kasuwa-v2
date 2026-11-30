import { Inject, Injectable } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService } from '../../core/db/db.service';
import { badRequest, notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';
import { objectQuality, recordQuality, type ObjectQuality, type RecordQuality } from './quality.logic';

const SAMPLE = 5_000;
const MAX_TRANSFER = 5_000;

export type TransferInput = { object: string; filter?: Filter; fromOwnerId?: string | null; toOwnerId: string; ownerField?: string; dryRun?: boolean };
export type TransferResult = { matched: number; transferred: number; failed: { id: string; error: string }[]; dryRun: boolean; capped: boolean; logId: string };

@Injectable()
export class QualityService {
  constructor(private readonly db: DbService, @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway) {}

  async forRecord(ctx: RequestContext, object: string, id: string): Promise<RecordQuality> {
    const meta = await this.gateway.getObject(ctx, object).catch(() => null);
    if (!meta) throw notFound(`Unknown object "${object}"`);
    const page = await this.gateway.query(ctx, object, { filter: { id: { eq: id } } as Filter, limit: 1 });
    if (!page.rows[0]) throw notFound('Record not found');
    return recordQuality(meta.fields, page.rows[0]);
  }

  /** Quality of up to 5,000 readable records of an object (the most recently updated first). */
  async forObject(ctx: RequestContext, object: string): Promise<ObjectQuality & { sampled: boolean }> {
    const meta = await this.gateway.getObject(ctx, object).catch(() => null);
    if (!meta) throw notFound(`Unknown object "${object}"`);
    const recs: Record<string, unknown>[] = [];
    let sampled = false;
    outer: for await (const page of iterateRecords(this.gateway, ctx, object, { sort: [{ field: 'updatedAt', dir: 'desc' }] })) {
      for (const r of page) {
        if (recs.length >= SAMPLE) { sampled = true; break outer; }
        recs.push(r);
      }
    }
    return { ...objectQuality(meta.fields, recs), sampled };
  }

  /** Records untouched for `days` (default 180), oldest first. */
  async stale(ctx: RequestContext, object: string, days = 180, limit = 100) {
    if (!Number.isInteger(days) || days < 1) throw badRequest('days must be a positive whole number');
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    const meta = await this.gateway.getObject(ctx, object).catch(() => null);
    if (!meta) throw notFound(`Unknown object "${object}"`);
    const page = await this.gateway.query(ctx, object, { filter: { updatedAt: { lt: cutoff } } as Filter, sort: [{ field: 'updatedAt', dir: 'asc' }], limit: Math.min(limit, 500) });
    const label = meta.labelIdentifierField;
    return {
      cutoff, count: page.rows.length, hasMore: page.hasNextPage,
      records: page.rows.map((r) => ({ id: r.id, name: label ? r[label] : null, updatedAt: r.updatedAt, ownerId: r.ownerId ?? null })),
    };
  }

  /**
   * Reassigns the owner of every matching record. Each change goes through the records layer, so write permissions, field
   * permissions, validation hooks and audit all apply per record; the ones that fail are reported, not skipped silently.
   */
  async transfer(ctx: RequestContext, input: TransferInput): Promise<TransferResult> {
    const meta = await this.gateway.getObject(ctx, input.object).catch(() => null);
    if (!meta) throw notFound(`Unknown object "${input.object}"`);
    const ownerField = input.ownerField ?? (meta.fields.some((f) => f.apiName === 'ownerId') ? 'ownerId' : null);
    const field = meta.fields.find((f) => f.apiName === ownerField);
    if (!ownerField || !field || field.relation?.targetObject !== 'tenantMember') throw badRequest('This object has no member owner field to transfer', [{ field: 'ownerField', message: 'Must be a relation to a member' }]);
    const member = await this.db.withTenantTx(ctx, async (tx) => (await tx.execute(sql`select 1 from tenant_member where id = ${input.toOwnerId} and status = 'active'`)).rows.length);
    if (!member) throw badRequest('The new owner is not an active member', [{ field: 'toOwnerId', message: 'Unknown member' }]);

    const parts: Filter[] = [];
    if (input.filter && Object.keys(input.filter).length) parts.push(input.filter);
    if (input.fromOwnerId !== undefined) parts.push({ [ownerField]: input.fromOwnerId === null ? { isEmpty: true } : { eq: input.fromOwnerId } } as Filter);
    parts.push({ [ownerField]: { neq: input.toOwnerId } } as Filter);
    // A transfer must name its scope: an unfiltered run would move everything.
    if (parts.length === 1) throw badRequest('Provide a filter or a current owner to scope the transfer');

    const ids: string[] = [];
    let capped = false;
    outer: for await (const page of iterateRecords(this.gateway, ctx, input.object, { filter: { and: parts } as Filter })) {
      for (const r of page) {
        if (ids.length >= MAX_TRANSFER) { capped = true; break outer; }
        ids.push(r.id);
      }
    }
    const failed: { id: string; error: string }[] = [];
    let done = 0;
    if (!input.dryRun) {
      for (const id of ids) {
        try {
          await this.gateway.update(ctx, input.object, id, { [ownerField]: input.toOwnerId });
          done++;
        } catch (e) {
          failed.push({ id, error: (e as Error).message });
        }
      }
    }
    const logId = await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`insert into mass_transfer_log (tenant_id, object, filter, owner_field, from_owner_id, to_owner_id, matched, transferred, dry_run, performed_by)
        values (${ctx.tenantId}, ${input.object}, ${JSON.stringify(input.filter ?? {})}::jsonb, ${ownerField}, ${input.fromOwnerId ?? null}, ${input.toOwnerId}, ${ids.length}, ${done}, ${!!input.dryRun}, ${ctx.memberId}) returning id`);
      return (r.rows[0] as { id: string }).id;
    });
    return { matched: ids.length, transferred: done, failed, dryRun: !!input.dryRun, capped, logId };
  }

  history(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => (await tx.execute(sql`select id, object, filter, owner_field as "ownerField", from_owner_id as "fromOwnerId", to_owner_id as "toOwnerId",
      matched, transferred, dry_run as "dryRun", performed_by as "performedBy", created_at as "createdAt" from mass_transfer_log order by created_at desc limit 100`)).rows);
  }
}
