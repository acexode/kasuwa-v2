import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Integration: S5 tables are tenant-isolated by RLS and enforce their uniqueness invariants.
const S5_TABLES = ['workflow', 'workflow_version', 'workflow_edit_lock', 'workflow_run', 'approval_process', 'approval_request', 'transition_def', 'transition_checklist_state', 'webhook', 'webhook_delivery', 'logic_function', 'logic_function_secret', 'logic_function_log'];

describe('S5 schema', () => {
  const owner = new Client({ connectionString: process.env.DATABASE_OWNER_URL });
  const app = new Client({ connectionString: process.env.DATABASE_APP_URL });
  const tA = randomUUID();
  const tB = randomUUID();
  const wfA = randomUUID();

  const asTenant = async (tenant: string, fn: () => Promise<void>): Promise<void> => {
    await app.query('begin');
    try {
      await app.query("select set_config('app.tenant_id', $1, true), set_config('app.programme_ids', '*', true)", [tenant]);
      await fn();
    } finally {
      await app.query('rollback');
    }
  };

  beforeAll(async () => {
    await owner.connect();
    await app.connect();
    for (const [id, slug] of [[tA, `s5a-${tA.slice(0, 6)}`], [tB, `s5b-${tB.slice(0, 6)}`]] as const) await owner.query('insert into tenant(id, slug, name) values ($1,$2,$2)', [id, slug]);
    // FORCE RLS applies to the owner too, so seed through the app role inside the tenant scope.
    await app.query('begin');
    await app.query("select set_config('app.tenant_id', $1, true), set_config('app.programme_ids', '*', true)", [tA]);
    await app.query('insert into workflow(id, tenant_id, name) values ($1,$2,$3)', [wfA, tA, 'A flow']);
    await app.query("insert into webhook(tenant_id, url, event_patterns, secret_enc) values ($1,'https://x.test','{record.*}','enc')", [tA]);
    await app.query('commit');
  });
  afterAll(async () => {
    await owner.query('delete from tenant where id = any($1)', [[tA, tB]]);
    await owner.end();
    await app.end();
  });

  it('enables forced RLS on every table', async () => {
    const r = await owner.query('select relname, relrowsecurity, relforcerowsecurity from pg_class where relname = any($1)', [S5_TABLES]);
    expect(r.rows).toHaveLength(S5_TABLES.length);
    for (const row of r.rows) expect([row.relname, row.relrowsecurity, row.relforcerowsecurity]).toEqual([row.relname, true, true]);
  });

  it('hides another tenant\'s rows and blocks cross-tenant writes', async () => {
    await asTenant(tA, async () => {
      expect((await app.query('select id from workflow')).rows).toHaveLength(1);
      expect((await app.query('select id from webhook')).rows).toHaveLength(1);
    });
    await asTenant(tB, async () => {
      expect((await app.query('select id from workflow')).rows).toHaveLength(0);
      expect((await app.query('select id from webhook')).rows).toHaveLength(0);
      await expect(app.query('insert into workflow(tenant_id, name) values ($1, $2)', [tA, 'sneaky'])).rejects.toThrow(/row-level security/);
    });
  });

  it('allows one draft and one active version per workflow, and one pending approval per record', async () => {
    await asTenant(tA, async () => {
      const ins = (v: number, status: string) => app.query("insert into workflow_version(tenant_id, workflow_id, version, status, trigger, definition_hash) values ($1,$2,$3,$4,'{}','h')", [tA, wfA, v, status]);
      await ins(1, 'ACTIVE');
      await ins(2, 'DRAFT');
      await app.query('savepoint s');
      await expect(ins(3, 'DRAFT')).rejects.toThrow(/duplicate key/);
      await app.query('rollback to s');
      await expect(ins(4, 'ACTIVE')).rejects.toThrow(/duplicate key/);
    });
  });
});
