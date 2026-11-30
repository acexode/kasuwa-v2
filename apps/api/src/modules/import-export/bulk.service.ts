import { Inject, Injectable } from '@nestjs/common';
import { FilterSchema, type Filter } from '@kasuwa/shared';
import { z } from 'zod';
import { badRequest } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';

export const MAX_BULK = 50_000;

/** Targets either an explicit id list or everything matching a filter (the "select all N" case). */
export const BulkTargetSchema = z
  .object({ ids: z.array(z.string().uuid()).min(1).max(MAX_BULK).optional(), filter: FilterSchema.optional(), withDeleted: z.boolean().optional() })
  .refine((v) => !!v.ids !== !!v.filter, { message: 'Provide either ids or filter' });
export const BulkUpdateSchema = BulkTargetSchema.and(z.object({ set: z.record(z.string(), z.unknown()).refine((s) => Object.keys(s).length > 0, 'set must not be empty') }));
export type BulkResult = { matched: number; succeeded: number; failed: { id: string; error: string }[] };

@Injectable()
export class BulkService {
  constructor(@Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway) {}

  private async targets(ctx: RequestContext, object: string, t: { ids?: string[]; filter?: Filter }): Promise<string[]> {
    if (t.ids) return [...new Set(t.ids)];
    const ids: string[] = [];
    for await (const page of iterateRecords(this.gateway, ctx, object, { filter: t.filter })) {
      for (const r of page) ids.push(r.id);
      if (ids.length > MAX_BULK) throw badRequest(`Too many records (max ${MAX_BULK}); narrow the filter`);
    }
    return ids;
  }

  private async each(ctx: RequestContext, object: string, t: { ids?: string[]; filter?: Filter }, fn: (id: string) => Promise<unknown>): Promise<BulkResult> {
    const ids = await this.targets(ctx, object, t);
    const failed: BulkResult['failed'] = [];
    for (const id of ids) {
      try {
        await fn(id);
      } catch (e) {
        failed.push({ id, error: (e as Error).message });
      }
    }
    return { matched: ids.length, succeeded: ids.length - failed.length, failed: failed.slice(0, 100) };
  }

  update(ctx: RequestContext, object: string, t: { ids?: string[]; filter?: Filter }, set: Record<string, unknown>): Promise<BulkResult> {
    return this.each(ctx, object, t, (id) => this.gateway.update(ctx, object, id, set));
  }

  delete(ctx: RequestContext, object: string, t: { ids?: string[]; filter?: Filter }): Promise<BulkResult> {
    return this.each(ctx, object, t, (id) => this.gateway.softDelete(ctx, object, id));
  }

  /** Restore targets trashed records, so a filter-based restore must include the deleted ones: ids only. */
  restore(ctx: RequestContext, object: string, ids: string[]): Promise<BulkResult> {
    return this.each(ctx, object, { ids }, (id) => this.gateway.restore(ctx, object, id));
  }
}
