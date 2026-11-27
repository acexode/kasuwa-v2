import { Pool } from 'pg';
import { z } from 'zod';

export type WarehouseColumn = { name: string; type: 'text' | 'double precision' | 'boolean' | 'timestamptz' | 'date' | 'jsonb' };

/** A destination the sync can write whole tables into. Writes replace the table atomically. */
export type WarehouseDriver = {
  readonly id: 'postgres' | 'bigquery' | 'snowflake';
  test(): Promise<void>;
  replaceTable(schema: string, table: string, columns: WarehouseColumn[], rows: unknown[][]): Promise<number>;
  close(): Promise<void>;
};

export const PostgresConfigSchema = z.object({ connectionString: z.string().min(10) });
export const BigQueryConfigSchema = z.object({ projectId: z.string().min(1), dataset: z.string().min(1), credentialsJson: z.string().min(2) });
export const SnowflakeConfigSchema = z.object({ account: z.string().min(1), user: z.string().min(1), password: z.string().min(1), warehouse: z.string().min(1), database: z.string().min(1) });

export class DriverNotAvailableError extends Error {}

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;
export function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`Unsafe identifier "${name}"`);
  return `"${name}"`;
}

export const snake = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase().replace(/^([0-9])/, '_$1').slice(0, 60);

const BATCH = 200;

export class PostgresDriver implements WarehouseDriver {
  readonly id = 'postgres' as const;
  private readonly pool: Pool;

  constructor(cfg: z.infer<typeof PostgresConfigSchema>) {
    this.pool = new Pool({ connectionString: cfg.connectionString, max: 2, connectionTimeoutMillis: 8000 });
    this.pool.on('error', () => undefined);
  }

  async test(): Promise<void> {
    await this.pool.query('select 1');
  }

  async replaceTable(schema: string, table: string, columns: WarehouseColumn[], rows: unknown[][]): Promise<number> {
    const s = ident(schema);
    const t = `${s}.${ident(table)}`;
    const staging = `${s}.${ident(`${table}_next`)}`;
    const c = await this.pool.connect();
    try {
      await c.query('begin');
      await c.query(`create schema if not exists ${s}`);
      await c.query(`drop table if exists ${staging}`);
      await c.query(`create table ${staging} (${columns.map((col) => `${ident(col.name)} ${col.type}`).join(', ')})`);
      for (let i = 0; i < rows.length; i += BATCH) {
        const chunk = rows.slice(i, i + BATCH);
        const params: unknown[] = [];
        const tuples = chunk.map((r) => `(${r.map((v) => { params.push(v === undefined ? null : v); return `$${params.length}`; }).join(', ')})`);
        await c.query(`insert into ${staging} (${columns.map((x) => ident(x.name)).join(', ')}) values ${tuples.join(', ')}`, params);
      }
      await c.query(`drop table if exists ${t}`);
      await c.query(`alter table ${staging} rename to ${ident(table)}`);
      await c.query('commit');
      return rows.length;
    } catch (e) {
      await c.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/** Interface-complete stub: the real client is added when a tenant needs it, without changing callers. */
class StubDriver implements WarehouseDriver {
  constructor(readonly id: 'bigquery' | 'snowflake') {}
  async test(): Promise<void> {
    throw new DriverNotAvailableError(`The ${this.id} driver is not available yet`);
  }
  async replaceTable(): Promise<number> {
    throw new DriverNotAvailableError(`The ${this.id} driver is not available yet`);
  }
  async close(): Promise<void> {}
}

export function createDriver(id: string, config: unknown): WarehouseDriver {
  switch (id) {
    case 'postgres': return new PostgresDriver(PostgresConfigSchema.parse(config));
    case 'bigquery': BigQueryConfigSchema.parse(config); return new StubDriver('bigquery');
    case 'snowflake': SnowflakeConfigSchema.parse(config); return new StubDriver('snowflake');
    default: throw new Error(`Unknown warehouse driver "${id}"`);
  }
}

export function columnType(fieldType: string): WarehouseColumn['type'] {
  switch (fieldType) {
    case 'NUMBER': case 'NUMERIC': case 'RATING': case 'POSITION': return 'double precision';
    case 'BOOLEAN': return 'boolean';
    case 'DATE_TIME': return 'timestamptz';
    case 'DATE': return 'date';
    case 'TEXT': case 'UUID': case 'SELECT': case 'RICH_TEXT': return 'text';
    default: return 'jsonb';
  }
}

/** Cell value for a column type: composite values are serialised, text stays text. */
export function cell(type: WarehouseColumn['type'], v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (type === 'jsonb') return JSON.stringify(v);
  if (type === 'text') return typeof v === 'string' ? v : JSON.stringify(v);
  return v;
}
