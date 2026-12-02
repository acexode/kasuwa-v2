import { createSign } from 'node:crypto';
import type { z } from 'zod';
import { ident, type BigQueryConfigSchema, type SnowflakeConfigSchema, type WarehouseColumn, type WarehouseDriver } from './warehouse.drivers';

/** Injectable for tests; production uses the global fetch. */
export type FetchFn = typeof fetch;
const TIMEOUT_MS = 30_000;

async function json(res: Response, what: string): Promise<Record<string, unknown>> {
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try { body = text ? (JSON.parse(text) as Record<string, unknown>) : {}; } catch { /* non-JSON error page */ }
  if (!res.ok) {
    const err = body.error as { message?: string } | string | undefined;
    const msg = typeof err === 'string' ? err : err?.message ?? (body.message as string | undefined) ?? text.slice(0, 200);
    throw new Error(`${what} failed (${res.status}): ${msg}`);
  }
  return body;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- BigQuery (REST v2) -------------------------------------------------------------------------------------------

const BQ_TYPES: Record<WarehouseColumn['type'], string> = { text: 'STRING', 'double precision': 'FLOAT', boolean: 'BOOLEAN', timestamptz: 'TIMESTAMP', date: 'DATE', jsonb: 'STRING' };

/** Service-account JWT bearer flow; the token is cached until shortly before it expires. */
export class BigQueryDriver implements WarehouseDriver {
  readonly id = 'bigquery' as const;
  private token: { value: string; exp: number } | null = null;
  private readonly creds: { client_email: string; private_key: string; token_uri?: string };

  constructor(private readonly cfg: z.infer<typeof BigQueryConfigSchema>, private readonly fetchFn: FetchFn = fetch) {
    const parsed = JSON.parse(cfg.credentialsJson) as { client_email?: string; private_key?: string; token_uri?: string };
    if (!parsed.client_email || !parsed.private_key) throw new Error('credentialsJson must be a service-account key with client_email and private_key');
    this.creds = { client_email: parsed.client_email, private_key: parsed.private_key, token_uri: parsed.token_uri };
  }

  private async accessToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (this.token && this.token.exp - 60 > now) return this.token.value;
    const uri = this.creds.token_uri ?? 'https://oauth2.googleapis.com/token';
    const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = b64url(JSON.stringify({ iss: this.creds.client_email, scope: 'https://www.googleapis.com/auth/bigquery', aud: uri, iat: now, exp: now + 3600 }));
    const sig = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(this.creds.private_key).toString('base64url');
    const res = await this.fetchFn(uri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${sig}` }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await json(res, 'BigQuery sign-in');
    this.token = { value: String(body.access_token), exp: now + Number(body.expires_in ?? 3600) };
    return this.token.value;
  }

  private base = () => `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(this.cfg.projectId)}`;

  async test(): Promise<void> {
    const res = await this.fetchFn(`${this.base()}/datasets/${encodeURIComponent(this.cfg.dataset)}`, { headers: { authorization: `Bearer ${await this.accessToken()}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    await json(res, 'BigQuery dataset check');
  }

  /** A load job with WRITE_TRUNCATE replaces the table in one step, so readers never see a half-written table. The target schema maps to the configured dataset. */
  async replaceTable(_schema: string, table: string, columns: WarehouseColumn[], rows: unknown[][]): Promise<number> {
    ident(table);
    const token = await this.accessToken();
    const metadata = {
      configuration: {
        load: {
          destinationTable: { projectId: this.cfg.projectId, datasetId: this.cfg.dataset, tableId: table },
          sourceFormat: 'NEWLINE_DELIMITED_JSON',
          writeDisposition: 'WRITE_TRUNCATE',
          createDisposition: 'CREATE_IF_NEEDED',
          schema: { fields: columns.map((c) => ({ name: c.name, type: BQ_TYPES[c.type], mode: 'NULLABLE' })) },
        },
      },
    };
    const data = rows.map((r) => JSON.stringify(Object.fromEntries(columns.map((c, i) => [c.name, r[i] ?? null])))).join('\n');
    const boundary = `kasuwa${Date.now().toString(36)}`;
    const body = `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\ncontent-type: application/octet-stream\r\n\r\n${data}\r\n--${boundary}--`;
    const start = await json(await this.fetchFn(`https://bigquery.googleapis.com/upload/bigquery/v2/projects/${encodeURIComponent(this.cfg.projectId)}/jobs?uploadType=multipart`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/related; boundary=${boundary}` },
      body,
      signal: AbortSignal.timeout(120_000),
    }), 'BigQuery load');
    const ref = start.jobReference as { jobId: string; location?: string };
    for (let i = 0; i < 90; i++) {
      const loc = ref.location ? `?location=${encodeURIComponent(ref.location)}` : '';
      const job = await json(await this.fetchFn(`${this.base()}/jobs/${ref.jobId}${loc}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) }), 'BigQuery job status');
      const st = job.status as { state: string; errorResult?: { message?: string } };
      if (st.state === 'DONE') {
        if (st.errorResult) throw new Error(`BigQuery load failed: ${st.errorResult.message ?? 'unknown error'}`);
        return rows.length;
      }
      await sleep(i < 5 ? 500 : 2000);
    }
    throw new Error('BigQuery load did not finish in time');
  }

  async close(): Promise<void> {}
}

// ---- Snowflake (REST session + query endpoints) -------------------------------------------------------------------

const SF_TYPES: Record<WarehouseColumn['type'], string> = { text: 'VARCHAR', 'double precision': 'FLOAT', boolean: 'BOOLEAN', timestamptz: 'TIMESTAMP_TZ', date: 'DATE', jsonb: 'VARCHAR' };
const SF_BIND: Record<WarehouseColumn['type'], string> = { text: 'TEXT', 'double precision': 'REAL', boolean: 'BOOLEAN', timestamptz: 'TEXT', date: 'TEXT', jsonb: 'TEXT' };
const SF_BATCH = 100;
type Bindings = Record<string, { type: string; value: string | null }>;

/** Password login through the session endpoint, then statements through the query endpoint with the session token. */
export class SnowflakeDriver implements WarehouseDriver {
  readonly id = 'snowflake' as const;
  private token: string | null = null;

  constructor(private readonly cfg: z.infer<typeof SnowflakeConfigSchema>, private readonly fetchFn: FetchFn = fetch) {
    if (!/^[A-Za-z0-9._-]+$/.test(cfg.account)) throw new Error('Unsafe Snowflake account identifier');
  }

  private host = () => `https://${this.cfg.account}.snowflakecomputing.com`;

  private async login(): Promise<string> {
    if (this.token) return this.token;
    const q = `warehouse=${encodeURIComponent(this.cfg.warehouse)}&databaseName=${encodeURIComponent(this.cfg.database)}`;
    const res = await this.fetchFn(`${this.host()}/session/v1/login-request?${q}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ data: { LOGIN_NAME: this.cfg.user, PASSWORD: this.cfg.password, ACCOUNT_NAME: this.cfg.account.split('.')[0], CLIENT_APP_ID: 'Kasuwa', CLIENT_APP_VERSION: '1.0' } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await json(res, 'Snowflake sign-in');
    if (body.success === false) throw new Error(`Snowflake sign-in failed: ${String(body.message ?? 'rejected')}`);
    this.token = String((body.data as { token: string }).token);
    return this.token;
  }

  private async run(sqlText: string, bindings?: Bindings): Promise<void> {
    const token = await this.login();
    const res = await this.fetchFn(`${this.host()}/queries/v1/query-request?requestId=${crypto.randomUUID()}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Snowflake Token="${token}"` },
      body: JSON.stringify({ sqlText, ...(bindings ? { bindings } : {}) }),
      signal: AbortSignal.timeout(120_000),
    });
    const body = await json(res, 'Snowflake query');
    if (body.success === false) throw new Error(`Snowflake query failed: ${String(body.message ?? 'unknown error')}`);
  }

  async test(): Promise<void> {
    await this.run('select 1');
  }

  /** Loads a staging table, then swaps it with the live one so readers see the old or the new table, never a partial one. */
  async replaceTable(schema: string, table: string, columns: WarehouseColumn[], rows: unknown[][]): Promise<number> {
    const s = `${ident(this.cfg.database.toLowerCase().replace(/[^a-z0-9_]/g, '_'))}.${ident(schema)}`;
    const live = `${s}.${ident(table)}`;
    const staging = `${s}.${ident(`${table}_next`)}`;
    const defs = columns.map((c) => `${ident(c.name)} ${SF_TYPES[c.type]}`).join(', ');
    await this.run(`create schema if not exists ${s}`);
    await this.run(`create or replace table ${staging} (${defs})`);
    for (let i = 0; i < rows.length; i += SF_BATCH) {
      const chunk = rows.slice(i, i + SF_BATCH);
      const bindings: Bindings = {};
      let n = 0;
      // Timestamps and dates travel as text and are cast on the way in.
      const select = columns.map((c, ci) => (c.type === 'timestamptz' ? `to_timestamp_tz(column${ci + 1})` : c.type === 'date' ? `to_date(column${ci + 1})` : `column${ci + 1}`)).join(', ');
      const tuples = chunk.map((r) => {
        const cells = columns.map((c, ci) => {
          const v = r[ci];
          n += 1;
          bindings[String(n)] = { type: SF_BIND[c.type], value: v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v) };
          return '?';
        });
        return `(${cells.join(', ')})`;
      });
      await this.run(`insert into ${staging} (${columns.map((c) => ident(c.name)).join(', ')}) select ${select} from values ${tuples.join(', ')}`, bindings);
    }
    await this.run(`create table if not exists ${live} like ${staging}`);
    await this.run(`alter table ${staging} swap with ${live}`);
    await this.run(`drop table if exists ${staging}`);
    return rows.length;
  }

  async close(): Promise<void> {
    if (!this.token) return;
    const token = this.token;
    this.token = null;
    await this.fetchFn(`${this.host()}/session?delete=true`, { method: 'POST', headers: { authorization: `Snowflake Token="${token}"`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
  }
}
