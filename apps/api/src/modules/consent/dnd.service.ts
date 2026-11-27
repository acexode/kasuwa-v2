import { Injectable, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, unprocessable } from '../../core/http/problem';
import { RecordWriteHookRegistry } from '../../core/records/write-hooks';
import type { RequestContext } from '../../core/request-context/request-context';
import { parseCsv } from '../import-export/csv';
import { ConsentService } from './consent.service';
import { normaliseE164 } from './phone';

export type DndSource = 'TENANT' | 'NCC' | 'CUSTOMER_REQUEST';

export type DndImportResult = { total: number; added: number; updated: number; invalid: { line: number; value: string }[] };

/** Where NCC registry data comes from. The live NCC API is not integrated: the default driver says so. */
export type DndRegistryDriver = { name: string; fetchNumbers(): Promise<string[]> };
export const NCC_API_DRIVER_STUB: DndRegistryDriver = {
  name: 'ncc-api-stub',
  fetchNumbers: async () => {
    throw new Error('NCC DND registry API is not configured; upload the registry CSV instead');
  },
};

const CHUNK = 500;

@Injectable()
export class DndService implements OnModuleInit {
  driver: DndRegistryDriver = NCC_API_DRIVER_STUB;

  constructor(
    private readonly dbs: DbService,
    private readonly consent: ConsentService,
    private readonly hooks: RecordWriteHookRegistry,
    private readonly outbox: OutboxService,
  ) {}

  onModuleInit(): void {
    // Generic record writes to the DND list must store normalised E.164 numbers.
    this.hooks.register({
      id: 'w49-dnd-normalise', objects: ['dndEntry'], ops: ['create', 'update'], order: 20,
      run: async ({ patch, tx, op }) => {
        if (op === 'update' && !('e164' in patch)) return;
        const s = await this.consent.settings(tx);
        const n = normaliseE164(typeof patch.e164 === 'string' ? patch.e164 : null, s.defaultCountry);
        if (!n) throw new UnprocessableEntityException({ message: 'Invalid phone number', errors: [{ field: 'e164', message: 'Not a valid phone number' }] });
        patch.e164 = n.e164;
      },
    });
  }

  /** Adds (or refreshes) numbers; returns counts. `numbers` may be in any common format. */
  async addNumbers(ctx: RequestContext, tx: Tx, numbers: { value: string; line?: number }[], source: DndSource, reason?: string): Promise<DndImportResult> {
    const s = await this.consent.settings(tx);
    const valid = new Map<string, true>();
    const invalid: DndImportResult['invalid'] = [];
    for (const [i, n] of numbers.entries()) {
      const e = normaliseE164(n.value, s.defaultCountry);
      if (e) valid.set(e.e164, true);
      else invalid.push({ line: n.line ?? i + 1, value: n.value });
    }
    const list = [...valid.keys()];
    let added = 0;
    let updated = 0;
    for (let i = 0; i < list.length; i += CHUNK) {
      const chunk = list.slice(i, i + CHUNK);
      const res = await rows<{ inserted: boolean }>(
        tx,
        sql`insert into dnd_entry (tenant_id, e164, source, reason, created_by, updated_by)
            values ${sql.join(chunk.map((e) => sql`(${ctx.tenantId}, ${e}, ${source}, ${reason ?? null}, ${JSON.stringify({ source: 'SYSTEM', id: ctx.actor.id, name: ctx.userName ?? 'System' })}::jsonb, ${JSON.stringify({ source: 'SYSTEM', id: ctx.actor.id, name: ctx.userName ?? 'System' })}::jsonb)`), sql`, `)}
            on conflict (tenant_id, e164) where deleted_at is null do update set source = excluded.source, reason = coalesce(excluded.reason, dnd_entry.reason), updated_at = now()
            returning (xmax = 0) as inserted`,
      );
      for (const r of res) {
        if (r.inserted) added++;
        else updated++;
      }
    }
    await this.outbox.emit(tx, ctx, { type: 'dnd.imported', object: 'dndEntry', payload: { source, added, updated, invalid: invalid.length } });
    return { total: numbers.length, added, updated, invalid };
  }

  /** CSV with one number per row (first column, or a column headed phone/number/msisdn/e164). */
  async importCsv(ctx: RequestContext, csv: string, source: DndSource): Promise<DndImportResult> {
    if (csv.length > 20_000_000) throw badRequest('CSV is too large (20 MB maximum)');
    const table = parseCsv(csv);
    if (!table.length) throw badRequest('The CSV is empty');
    const head = table[0]!.map((h) => h.trim().toLowerCase());
    const named = head.findIndex((h) => ['phone', 'number', 'msisdn', 'e164', 'phone_number', 'phonenumber'].includes(h));
    const hasHeader = named >= 0 || head.every((h) => !/\d{6,}/.test(h));
    const col = named >= 0 ? named : 0;
    const body = hasHeader ? table.slice(1) : table;
    const numbers = body.flatMap((r, i) => (r[col]?.trim() ? [{ value: r[col]!.trim(), line: i + (hasHeader ? 2 : 1) }] : []));
    return this.dbs.withTenantTx(ctx, (tx) => this.addNumbers(ctx, tx, numbers, source));
  }

  /** Uses the configured registry driver (a stub until the NCC API is wired). */
  async syncFromRegistry(ctx: RequestContext): Promise<DndImportResult> {
    const numbers = await this.driver.fetchNumbers().catch((e: Error) => {
      throw unprocessable(e.message);
    });
    return this.dbs.withTenantTx(ctx, (tx) => this.addNumbers(ctx, tx, numbers.map((value) => ({ value })), 'NCC'));
  }

  async list(ctx: RequestContext, q: { search?: string; source?: string; limit?: number; offset?: number }) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
      const where = [sql`deleted_at is null`];
      if (q.search) where.push(sql`e164 like ${'%' + q.search.replace(/[^\d+]/g, '') + '%'}`);
      if (q.source) where.push(sql`source = ${q.source}`);
      const w = sql.join(where, sql` and `);
      const r = await rows<{ id: string; e164: string; source: string; reason: string | null; expires_at: string | null; created_at: string }>(
        tx, sql`select id, e164, source, reason, expires_at, created_at from dnd_entry where ${w} order by created_at desc, id limit ${limit} offset ${q.offset ?? 0}`);
      const total = await rows<{ n: number }>(tx, sql`select count(*)::int as n from dnd_entry where ${w}`);
      return {
        data: r.map((e) => ({ id: e.id, e164: e.e164, source: e.source, reason: e.reason, expiresAt: e.expires_at ? toIso(e.expires_at) : null, createdAt: toIso(e.created_at) })),
        totalCount: total[0]?.n ?? 0,
      };
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update dnd_entry set deleted_at = now() where id = ${id} and deleted_at is null`);
      await this.outbox.emit(tx, ctx, { type: 'dnd.removed', object: 'dndEntry', recordId: id, payload: {} });
    });
  }
}
