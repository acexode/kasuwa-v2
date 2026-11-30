import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { DbService } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { DefsService } from '../metadata-advanced/defs.service';
import { FormulaService, type ChangeEvent } from './formula.service';

const BATCH = 500;

/**
 * Debounced, batched recompute of stored formulas. Record events for the same tenant and object arriving within
 * `debounceMs` are merged and processed together, in batches of 500 ids.
 */
@Injectable()
export class RecomputeScheduler implements OnApplicationShutdown {
  private readonly log = new Logger('RecomputeScheduler');
  private pending = new Map<string, { tenantId: string; object: string; ids: Set<string>; fields: Set<string> | '*'; timer: NodeJS.Timeout }>();
  debounceMs = 300;

  constructor(
    private readonly dbs: DbService,
    private readonly defs: DefsService,
    private readonly formulas: FormulaService,
  ) {}

  schedule(tenantId: string, ev: ChangeEvent): void {
    const key = `${tenantId}|${ev.object}`;
    let slot = this.pending.get(key);
    if (!slot) {
      slot = { tenantId, object: ev.object, ids: new Set(), fields: new Set(), timer: setTimeout(() => void this.flushKey(key), this.debounceMs) };
      slot.timer.unref?.();
      this.pending.set(key, slot);
    }
    ev.ids.forEach((i) => slot!.ids.add(i));
    if (ev.changedFields === '*' || slot.fields === '*') slot.fields = '*';
    else ev.changedFields.forEach((f) => (slot!.fields as Set<string>).add(f));
  }

  private async flushKey(key: string): Promise<void> {
    const slot = this.pending.get(key);
    if (!slot) return;
    this.pending.delete(key);
    clearTimeout(slot.timer);
    const ids = [...slot.ids];
    const changedFields = slot.fields === '*' ? '*' : [...slot.fields];
    try {
      for (let i = 0; i < ids.length; i += BATCH) {
        await this.dbs.withTenantTx(systemContext(slot.tenantId), async (tx) => {
          const defs = await this.defs.load(tx);
          await this.formulas.handleChange(tx, defs, { object: slot.object, ids: ids.slice(i, i + BATCH), changedFields });
        });
      }
    } catch (e) {
      this.log.error(`stored formula recompute failed for ${slot.object}: ${(e as Error).message}`);
    }
  }

  /** Processes everything pending now (shutdown, tests). */
  async flush(): Promise<void> {
    for (const key of [...this.pending.keys()]) await this.flushKey(key);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.flush();
  }
}
