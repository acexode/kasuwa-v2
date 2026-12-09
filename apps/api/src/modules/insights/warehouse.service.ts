import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ZodError } from 'zod';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest, notFound } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';
import { cell, columnType, createDriver, snake, type WarehouseColumn, type WarehouseDriver } from './warehouse.drivers';

export type SyncRow = { id: string; name: string; driver: string; targetSchema: string; objects: string[]; intervalMinutes: number; isActive: boolean; lastRunAt: string | null };
export type SyncInput = { name: string; driver: 'postgres' | 'bigquery' | 'snowflake'; config: unknown; targetSchema?: string; objects: string[]; intervalMinutes?: number };
export type RunResult = { runId: string; status: 'SUCCESS' | 'FAILED' | 'PARTIAL'; rows: Record<string, number>; error?: string };

const COLS = sql`id, name, driver, target_schema as "targetSchema", objects, interval_minutes as "intervalMinutes", is_active as "isActive", last_run_at as "lastRunAt"`;
const MAX_ROWS_PER_OBJECT = 500_000;

/** Injection point so tests can substitute the destination without a second database. */
export const WAREHOUSE_DRIVER_FACTORY = Symbol('WAREHOUSE_DRIVER_FACTORY');
export type DriverFactory = (driver: string, config: unknown) => WarehouseDriver;

@Injectable()
export class WarehouseService {
  private readonly log = new Logger('WarehouseService');
  private factory: DriverFactory = createDriver;

  constructor(
    private readonly db: DbService,
    private readonly crypto: EncryptionService,
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
  ) {}

  useFactory(f: DriverFactory): void {
    this.factory = f;
  }

  list(ctx: RequestContext): Promise<SyncRow[]> {
    return this.db.withTenantTx(ctx, (tx) => rows<SyncRow>(tx, sql`select ${COLS} from warehouse_sync order by name`));
  }

  async create(ctx: RequestContext, input: SyncInput): Promise<SyncRow> {
    const schema = snake(input.targetSchema ?? 'kasuwa');
    let driver: WarehouseDriver;
    try {
      driver = this.factory(input.driver, input.config); // validates the config shape
    } catch (e) {
      if (e instanceof ZodError) throw e;
      // e.g. a BigQuery key that is not a service-account key
      throw badRequest(`Invalid warehouse settings: ${(e as Error).message}`, [{ field: 'config', message: (e as Error).message }]);
    }
    try {
      await driver.test();
    } catch (e) {
      throw badRequest(`Could not connect to the warehouse: ${(e as Error).message}`, [{ field: 'config', message: 'Connection failed' }]);
    } finally {
      await driver.close();
    }
    for (const o of input.objects) if (!(await this.gateway.getObject(ctx, o).catch(() => null))) throw badRequest(`Unknown object "${o}"`);
    const enc = this.crypto.encrypt(JSON.stringify(input.config));
    return this.db.withTenantTx(ctx, async (tx) => (await row<SyncRow>(tx, sql`insert into warehouse_sync (tenant_id, name, driver, config_encrypted, target_schema, objects, interval_minutes)
      values (${ctx.tenantId}, ${input.name}, ${input.driver}, ${enc}, ${schema}, ${`{${input.objects.map((o) => `"${o}"`).join(',')}}`}::text[], ${input.intervalMinutes ?? 1440}) returning ${COLS}`))!);
  }

  async setActive(ctx: RequestContext, id: string, isActive: boolean): Promise<void> {
    const r = await this.db.withTenantTx(ctx, (tx) => row(tx, sql`update warehouse_sync set is_active = ${isActive} where id = ${id} returning id`));
    if (!r) throw notFound('Sync not found');
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`delete from warehouse_sync where id = ${id}`);
    });
  }

  runs(ctx: RequestContext, syncId: string) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, status, rows_exported as "rowsExported", error, started_at as "startedAt", finished_at as "finishedAt"
      from warehouse_sync_run where sync_id = ${syncId} order by started_at desc limit 50`));
  }

  /**
   * Exports each configured object in full, replacing the destination table. Rows are read through the records layer using
   * the context given (the cron passes a system context: only REVENUE_ADMIN can create a sync, so the export is admin-approved).
   * One failing object does not stop the others; the run is PARTIAL.
   */
  async run(ctx: RequestContext, id: string): Promise<RunResult> {
    const s = await this.db.withTenantTx(ctx, (tx) => row<SyncRow & { configEncrypted: string }>(tx, sql`select ${COLS}, config_encrypted as "configEncrypted" from warehouse_sync where id = ${id}`));
    if (!s) throw notFound('Sync not found');
    const run = await this.db.withTenantTx(ctx, async (tx) => (await row<{ id: string }>(tx, sql`insert into warehouse_sync_run (tenant_id, sync_id, status) values (${ctx.tenantId}, ${id}, 'FAILED') returning id`))!);
    const exported: Record<string, number> = {};
    const errors: string[] = [];
    let driver: WarehouseDriver | undefined;
    try {
      driver = this.factory(s.driver, JSON.parse(this.crypto.decrypt(s.configEncrypted)));
      for (const object of s.objects) {
        try {
          const meta = await this.gateway.getObject(ctx, object);
          const fields = meta.fields.filter((f) => f.readable !== false);
          const cols: WarehouseColumn[] = [{ name: 'id', type: 'text' }, ...fields.filter((f) => f.apiName !== 'id').map((f) => ({ name: snake(f.apiName), type: columnType(f.type) }))];
          const types = new Map(cols.map((c) => [c.name, c.type]));
          const data: unknown[][] = [];
          outer: for await (const page of iterateRecords(this.gateway, ctx, object, {})) {
            for (const r of page) {
              if (data.length >= MAX_ROWS_PER_OBJECT) break outer;
              data.push(cols.map((c) => {
                const field = c.name === 'id' ? 'id' : fields.find((f) => snake(f.apiName) === c.name)!.apiName;
                return cell(types.get(c.name)!, r[field]);
              }));
            }
          }
          exported[object] = await driver.replaceTable(s.targetSchema, snake(object), cols, data);
        } catch (e) {
          errors.push(`${object}: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      errors.push((e as Error).message);
    } finally {
      await driver?.close().catch(() => undefined);
    }
    const status = errors.length === 0 ? 'SUCCESS' : Object.keys(exported).length ? 'PARTIAL' : 'FAILED';
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update warehouse_sync_run set status = ${status}, rows_exported = ${JSON.stringify(exported)}::jsonb, error = ${errors.join('; ') || null}, finished_at = now() where id = ${run.id}`);
      await tx.execute(sql`update warehouse_sync set last_run_at = now() where id = ${id}`);
    });
    return { runId: run.id, status, rows: exported, error: errors.join('; ') || undefined };
  }

  /** Cron entry: runs every active sync of a tenant whose interval has elapsed. */
  async runDue(tenantId: string): Promise<number> {
    const sys = systemContext(tenantId);
    const due = await this.db.withTenantTx(sys, (tx) => rows<{ id: string }>(tx, sql`select id from warehouse_sync where is_active and (last_run_at is null or last_run_at <= now() - make_interval(mins => interval_minutes))`));
    for (const d of due) {
      try {
        await this.run(sys, d.id);
      } catch (e) {
        this.log.warn(`sync ${d.id} failed: ${(e as Error).message}`);
      }
    }
    return due.length;
  }
}
