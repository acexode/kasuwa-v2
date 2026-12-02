import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BigQueryDriver, SnowflakeDriver, type FetchFn } from './warehouse.rest-drivers';

type Call = { url: string; init?: RequestInit };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const recorder = (handler: (c: Call) => Response) => {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => { const c = { url: String(url), init }; calls.push(c); return handler(c); }) as FetchFn;
  return { calls, fn };
};

const COLS = [{ name: 'id', type: 'text' as const }, { name: 'amount', type: 'double precision' as const }, { name: 'at', type: 'timestamptz' as const }];

describe('BigQuery driver', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const credentialsJson = JSON.stringify({ client_email: 'svc@p.iam.gserviceaccount.com', private_key: privateKey });
  const cfg = { projectId: 'proj', dataset: 'ds', credentialsJson };

  it('rejects credentials without a key', () => {
    expect(() => new BigQueryDriver({ ...cfg, credentialsJson: '{}' })).toThrow(/client_email/);
  });

  it('signs in with a JWT and checks the dataset', async () => {
    const { calls, fn } = recorder((c) => (c.url.includes('oauth2') ? reply({ access_token: 'tok', expires_in: 3600 }) : reply({ id: 'proj:ds' })));
    await new BigQueryDriver(cfg, fn).test();
    expect(String(calls[0]!.init!.body)).toContain('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer');
    expect(calls[1]!.url).toContain('/projects/proj/datasets/ds');
    expect((calls[1]!.init!.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });

  it('replaces a table with a truncating load job and waits for it', async () => {
    let polls = 0;
    const { calls, fn } = recorder((c) => {
      if (c.url.includes('oauth2')) return reply({ access_token: 'tok' });
      if (c.url.includes('/upload/')) return reply({ jobReference: { jobId: 'j1' } });
      polls += 1;
      return reply({ status: { state: polls < 2 ? 'RUNNING' : 'DONE' } });
    });
    const n = await new BigQueryDriver(cfg, fn).replaceTable('kasuwa', 'person', COLS, [['a', 1, '2026-01-01T00:00:00Z'], ['b', null, null]]);
    expect(n).toBe(2);
    const up = calls.find((c) => c.url.includes('/upload/'))!;
    const body = String(up.init!.body);
    expect(body).toContain('WRITE_TRUNCATE');
    expect(body).toContain('{"id":"a","amount":1,"at":"2026-01-01T00:00:00Z"}');
    expect(body).toContain('{"id":"b","amount":null,"at":null}');
  }, 15_000);

  it('surfaces a failed load', async () => {
    const { fn } = recorder((c) => (c.url.includes('oauth2') ? reply({ access_token: 't' }) : c.url.includes('/upload/') ? reply({ jobReference: { jobId: 'j' } }) : reply({ status: { state: 'DONE', errorResult: { message: 'bad row' } } })));
    await expect(new BigQueryDriver(cfg, fn).replaceTable('s', 't', COLS, [])).rejects.toThrow(/bad row/);
  });

  it('reports API errors with the status', async () => {
    const { fn } = recorder((c) => (c.url.includes('oauth2') ? reply({ access_token: 't' }) : reply({ error: { message: 'Not found: Dataset' } }, 404)));
    await expect(new BigQueryDriver(cfg, fn).test()).rejects.toThrow(/404.*Not found/);
  });
});

describe('Snowflake driver', () => {
  const cfg = { account: 'xy12345.eu-west-1', user: 'u', password: 'p', warehouse: 'wh', database: 'ANALYTICS' };
  const handler = (c: Call) => (c.url.includes('login-request') ? reply({ success: true, data: { token: 'sess' } }) : reply({ success: true, data: {} }));

  it('rejects an unsafe account', () => {
    expect(() => new SnowflakeDriver({ ...cfg, account: 'a/b' })).toThrow(/account/);
  });

  it('signs in once and runs statements with the session token', async () => {
    const { calls, fn } = recorder(handler);
    const d = new SnowflakeDriver(cfg, fn);
    await d.test();
    await d.test();
    expect(calls.filter((c) => c.url.includes('login-request'))).toHaveLength(1);
    expect(calls[0]!.url.startsWith('https://xy12345.eu-west-1.snowflakecomputing.com/')).toBe(true);
    expect((calls[1]!.init!.headers as Record<string, string>).authorization).toBe('Snowflake Token="sess"');
  });

  it('loads a staging table and swaps it with the live one', async () => {
    const { calls, fn } = recorder(handler);
    const n = await new SnowflakeDriver(cfg, fn).replaceTable('kasuwa', 'person', COLS, [['a', 1, '2026-01-01T00:00:00Z']]);
    expect(n).toBe(1);
    const sqls = calls.filter((c) => c.url.includes('query-request')).map((c) => (JSON.parse(String(c.init!.body)) as { sqlText: string; bindings?: Record<string, { value: string | null }> }));
    expect(sqls.map((s) => s.sqlText.split(' ').slice(0, 3).join(' '))).toEqual(['create schema if', 'create or replace', 'insert into "analytics"."kasuwa"."person_next"', 'create table if', 'alter table "analytics"."kasuwa"."person_next"', 'drop table if']);
    const insert = sqls[2]!;
    expect(insert.sqlText).toContain('to_timestamp_tz(column3)');
    expect(insert.bindings).toEqual({ '1': { type: 'TEXT', value: 'a' }, '2': { type: 'REAL', value: '1' }, '3': { type: 'TEXT', value: '2026-01-01T00:00:00Z' } });
    expect(sqls[4]!.sqlText).toContain('swap with "analytics"."kasuwa"."person"');
  });

  it('turns a rejected login or query into an error', async () => {
    const bad = recorder((c) => (c.url.includes('login-request') ? reply({ success: false, message: 'Incorrect username or password' }) : reply({})));
    await expect(new SnowflakeDriver(cfg, bad.fn).test()).rejects.toThrow(/Incorrect username/);
    const failing = recorder((c) => (c.url.includes('login-request') ? reply({ success: true, data: { token: 't' } }) : reply({ success: false, message: 'SQL compilation error' })));
    await expect(new SnowflakeDriver(cfg, failing.fn).test()).rejects.toThrow(/compilation/);
  });
});
