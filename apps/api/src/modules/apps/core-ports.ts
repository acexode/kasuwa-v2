import { Injectable } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { DbService } from '../../core/db/db.service';
import { RecordsService } from '../../core/records/records.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../core/events/events.types';
import type { RequestContext } from '../../core/request-context/request-context';
import { TriggerService } from './trigger.service';
import { HooksService } from './hooks.service';
import type { AppRecordsPort } from './ports';

/**
 * Records for apps, through the core records engine with the app's own context, so object and field permissions of
 * the app's role apply exactly as for any other actor (and writes emit outbox events as usual).
 */
@Injectable()
export class CoreRecordsPort implements AppRecordsPort {
  constructor(private readonly db: DbService, private readonly records: RecordsService) {}

  async find(ctx: RequestContext, object: string, o: { filter?: unknown; sort?: string; limit?: number; cursor?: string } = {}) {
    const res = await this.db.withTenantTx(ctx, (tx) => this.records.list(tx, ctx, object, { filter: o.filter as Filter | undefined, sort: o.sort, limit: o.limit, cursor: o.cursor }));
    return { data: res.data as never, pageInfo: { endCursor: res.pageInfo.endCursor ?? null, hasNextPage: res.pageInfo.hasNextPage } };
  }

  async get(ctx: RequestContext, object: string, id: string) {
    try {
      return (await this.db.withTenantTx(ctx, (tx) => this.records.get(tx, ctx, object, id))) as never;
    } catch (e) {
      if ((e as { getStatus?: () => number }).getStatus?.() === 404) return null;
      throw e;
    }
  }

  create(ctx: RequestContext, object: string, data: Record<string, unknown>) {
    return this.db.withTenantTx(ctx, (tx) => this.records.create(tx, ctx, object, data)) as never;
  }

  update(ctx: RequestContext, object: string, id: string, data: Record<string, unknown>) {
    return this.db.withTenantTx(ctx, (tx) => this.records.update(tx, ctx, object, id, data)) as never;
  }

  async delete(ctx: RequestContext, object: string, id: string) {
    await this.db.withTenantTx(ctx, (tx) => this.records.softDelete(tx, ctx, object, id));
  }
}

/** Routes platform record events to app functions that subscribed to them in their manifests. */
@Injectable()
export class AppEventSubscriber {
  constructor(private readonly triggers: TriggerService, private readonly hooks: HooksService) {}

  @OnKasuwaEvent('record.*')
  async onRecordEvent(event: KasuwaEvent): Promise<void> {
    if (!event.object || !event.recordId) return;
    await this.hooks.deliver(event);
    // Apps must not be woken by their own bookkeeping.
    if (event.object.startsWith('app')) return;
    const p = event.payload as { record?: Record<string, unknown>; before?: Record<string, unknown>; after?: Record<string, unknown>; changedFields?: string[] };
    const payload = event.type === 'record.created' || event.type === 'record.restored'
      ? { after: p.record ?? p.after }
      : event.type === 'record.updated' ? { before: p.before, after: p.after, changedFields: p.changedFields } : { before: p.record ?? p.before };
    await this.triggers.dispatchRecordEvent(event.tenantId, { type: event.type, object: event.object, recordId: event.recordId, payload });
  }
}
