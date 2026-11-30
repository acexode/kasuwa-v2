import { Injectable } from '@nestjs/common';
import { DbService } from '../../core/db/db.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../core/events/events.types';
import { systemContext } from '../../core/request-context/request-context';
import { RecomputeScheduler } from '../formula/recompute.scheduler';
import { SearchService } from '../search/search.service';
import { AutoNumberService } from './auto-number.service';
import { DefsService } from './defs.service';

/** Event consumers: keep the search index fresh and stored formulas / rollups up to date. Idempotent. */
@Injectable()
export class DataModelSubscribers {
  constructor(
    private readonly dbs: DbService,
    private readonly defs: DefsService,
    private readonly search: SearchService,
    private readonly recompute: RecomputeScheduler,
    private readonly autoNumber: AutoNumberService,
  ) {}

  @OnKasuwaEvent('record.*')
  async onRecordEvent(event: KasuwaEvent): Promise<void> {
    if (!event.object || !event.recordId) return;
    const { object, recordId, tenantId } = event;
    await this.dbs.withTenantTx(systemContext(tenantId), async (tx) => {
      const defs = await this.defs.load(tx);
      if (event.type === 'record.created') {
        const o = defs.byApiName.get(object);
        if (o) await this.autoNumber.assign(tx, o, recordId);
      }
      await this.search.handleEvent(tx, tenantId, defs, { type: event.type, object, recordId });
    });
    const changed = event.type === 'record.updated' ? ((event.payload as { changedFields?: string[] }).changedFields ?? '*') : '*';
    this.recompute.schedule(tenantId, { object, ids: [recordId], changedFields: changed });
  }
}
