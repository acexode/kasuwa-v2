import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFile, AppConfig } from '../../src/core/config/config';
import { DbService } from '../../src/core/db/db.service';
import { RlsSyncService } from '../../src/modules/permissions/rls/rls-sync.service';

loadEnvFile();

/**
 * Proves that row rules, shares, hierarchy, private records and access paths are enforced by Postgres itself:
 * every read here is a raw query as `kasuwa_app` with only GUCs set, no application code in the path.
 */
describe('row-level access compiled into RLS', () => {
  let dbs: DbService;
  let sync: RlsSyncService;
  const id = () => randomUUID();

  type Tenant = { id: string; roles: Record<string, string>; members: Record<string, { member: string; user: string }>; obj: { company: string; person: string }; companies: Record<string, string>; persons: Record<string, string> };

  async function owner<T>(tenantId: string, fn: (q: (s: ReturnType<typeof sql>) => Promise<Record<string, unknown>[]>) => Promise<T>): Promise<T> {
    return dbs.ownerDb.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true), set_config('app.programme_ids', '*', true)`);
      return fn(async (s) => (await tx.execute(s)).rows as Record<string, unknown>[]);
    });
  }

  /** Raw app-role query with the same GUCs `withTenantTx` sets. */
  async function asUser<T>(t: Tenant, who: string, fn: (q: (s: ReturnType<typeof sql>) => Promise<Record<string, unknown>[]>) => Promise<T>): Promise<T> {
    const client = await dbs.appPool.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('app.programme_ids', '*', true)`, [t.id, t.members[who]!.user]);
      const dialect = new PgDialect();
      const out = await fn(async (s) => {
        const q = dialect.sqlToQuery(s);
        return (await client.query(q.sql, q.params as unknown[])).rows as Record<string, unknown>[];
      });
      await client.query('rollback');
      return out;
    } catch (e) {
      await client.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async function makeTenant(label: string): Promise<Tenant> {
    const t: Tenant = { id: id(), roles: {}, members: {}, obj: { company: id(), person: id() }, companies: {}, persons: {} };
    await dbs.ownerDb.execute(sql`insert into tenant (id, slug, name) values (${t.id}, ${`t-${label}-${t.id.slice(0, 8)}`}, ${label})`);
    await owner(t.id, async (q) => {
      for (const [name, parent] of [['admin', null], ['manager', null], ['sales', 'manager']] as const) {
        t.roles[name] = id();
        await q(sql`insert into role (id, tenant_id, universal_id, label, parent_role_id) values (${t.roles[name]}, ${t.id}, ${id()}, ${name}, ${parent ? t.roles[parent]! : null})`);
      }
      // sales is a child of manager: manager sits above sales in the hierarchy.
      for (const [name, roleName, region] of [['admin', 'admin', 'north'], ['mgr', 'manager', 'north'], ['s1', 'sales', 'north'], ['s2', 'sales', 'south']] as const) {
        const user = id();
        const member = id();
        await q(sql`insert into "user" (id, email, password_hash) values (${user}, ${`${name}-${user}@x.test`}, 'x')`);
        await q(sql`insert into tenant_member (id, tenant_id, user_id, attributes) values (${member}, ${t.id}, ${user}, ${JSON.stringify({ region })}::jsonb)`);
        await q(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${t.id}, ${t.roles[roleName]}, 'member', ${member})`);
        t.members[name] = { member, user };
      }
      await q(sql`insert into object_metadata (id, tenant_id, universal_id, api_name, label_singular, label_plural, storage, table_name)
        values (${t.obj.company}, ${t.id}, ${id()}, 'company', 'Company', 'Companies', 'table', 'company'),
               (${t.obj.person}, ${t.id}, ${id()}, 'person', 'Person', 'People', 'table', 'person')`);
      for (const [obj, api, type, custom] of [[t.obj.company, 'owner', 'RELATION', false], [t.obj.company, 'region', 'TEXT', true], [t.obj.person, 'company', 'RELATION', false]] as const) {
        await q(sql`insert into field_metadata (tenant_id, object_id, universal_id, api_name, label, type, is_custom) values (${t.id}, ${obj}, ${id()}, ${api}, ${api}, ${type}, ${custom})`);
      }
      const co: [string, string, string][] = [['c1', 's1', 'north'], ['c2', 's2', 'south'], ['c3', 'mgr', 'north']];
      for (const [name, ownerName, region] of co) {
        t.companies[name] = id();
        await q(sql`insert into company (id, tenant_id, name, owner_id, custom, created_by) values (${t.companies[name]}, ${t.id}, ${name}, ${t.members[ownerName]!.member}, ${JSON.stringify({ region })}::jsonb,
          ${JSON.stringify({ source: 'MANUAL', memberId: t.members[ownerName]!.member })}::jsonb)`);
      }
      for (const [name, comp] of [['p1', 'c1'], ['p2', 'c2']] as const) {
        t.persons[name] = id();
        await q(sql`insert into person (id, tenant_id, company_id, custom) values (${t.persons[name]}, ${t.id}, ${t.companies[comp]}, '{}')`);
      }
    });
    return t;
  }

  const names = async (t: Tenant, who: string, table: 'company' | 'person' = 'company'): Promise<string[]> =>
    asUser(t, who, async (q) => {
      const r = await q(sql.raw(`select ${table === 'company' ? 'name' : 'id::text as name'} from ${table} order by 1`));
      return r.map((x) => String(x.name));
    });

  let A: Tenant;
  let B: Tenant;

  const setRule = (t: Tenant, role: string, obj: string, predicate: unknown) =>
    owner(t.id, (q) => q(sql`insert into row_level_rule (tenant_id, role_id, object_id, predicate) values (${t.id}, ${t.roles[role]}, ${obj}, ${JSON.stringify(predicate)}::jsonb)
      on conflict (role_id, object_id) do update set predicate = excluded.predicate`));

  beforeAll(async () => {
    const env = process.env;
    dbs = new DbService({ DATABASE_APP_URL: env.DATABASE_APP_URL, DATABASE_OWNER_URL: env.DATABASE_OWNER_URL } as AppConfig);
    sync = new RlsSyncService(dbs);
    A = await makeTenant('a');
    B = await makeTenant('b');
  });

  afterAll(async () => {
    // Leave no generated policies behind if a test failed midway.
    for (const t of [A, B]) {
      if (!t) continue;
      await owner(t.id, async (q) => {
        await q(sql`delete from access_path`);
        await q(sql`delete from row_level_rule`);
        await q(sql`update object_metadata set is_private = false`);
      }).catch(() => undefined);
      await sync.syncTenant(t.id).catch(() => undefined);
    }
    await dbs.onApplicationShutdown();
  });

  it('without rules every member sees every row of the tenant, and nothing from another tenant', async () => {
    expect(await names(A, 's1')).toEqual(['c1', 'c2', 'c3']);
    expect(await names(B, 's1')).toEqual(['c1', 'c2', 'c3']);
    const a = await asUser(A, 's1', (q) => q(sql`select count(*)::int as n from company where tenant_id = ${B.id}`));
    expect(a[0]!.n).toBe(0);
  });

  it('owner = me rule restricts a role; other roles stay unrestricted', async () => {
    await setRule(A, 'sales', A.obj.company, { field: 'owner', op: 'eq', ref: 'currentMember.id' });
    await setRule(A, 'manager', A.obj.company, { field: 'owner', op: 'eq', ref: 'currentMember.id' });
    expect((await sync.syncObject(A.id, A.obj.company)).active).toBe(true);
    expect(await names(A, 's1')).toEqual(['c1']);
    expect(await names(A, 's2')).toEqual(['c2']);
    expect(await names(A, 'admin')).toEqual(['c1', 'c2', 'c3']);
  });

  it('does not leak the rule into another tenant that has the same table', async () => {
    expect(await names(B, 's1')).toEqual(['c1', 'c2', 'c3']);
  });

  it('role hierarchy: a manager also reads rows owned by subordinate roles, read-only', async () => {
    expect(await names(A, 'mgr')).toEqual(['c1', 'c2', 'c3']);
    const upd = await asUser(A, 'mgr', (q) => q(sql`update company set name = 'x' where id = ${A.companies.c1} returning id`));
    expect(upd).toHaveLength(0);
    const own = await asUser(A, 'mgr', (q) => q(sql`update company set name = 'c3' where id = ${A.companies.c3} returning id`));
    expect(own).toHaveLength(1);
  });

  it('a subordinate does not see upwards', async () => {
    expect(await names(A, 's1')).not.toContain('c3');
  });

  it('record shares grant read then edit by rank, to members, teams and roles', async () => {
    const share = (type: string, grantee: string, access: string) =>
      owner(A.id, (q) => q(sql`insert into record_share (tenant_id, object_id, record_id, grantee_type, grantee_id, access) values (${A.id}, ${A.obj.company}, ${A.companies.c2}, ${type}, ${grantee}, ${access})
        on conflict (object_id, record_id, grantee_type, grantee_id) do update set access = excluded.access`));
    await share('member', A.members.s1!.member, 'read');
    expect(await names(A, 's1')).toEqual(['c1', 'c2']);
    const blocked = await asUser(A, 's1', (q) => q(sql`update company set name = 'zz' where id = ${A.companies.c2} returning id`));
    expect(blocked).toHaveLength(0);
    await share('member', A.members.s1!.member, 'edit');
    const ok = await asUser(A, 's1', (q) => q(sql`update company set name = 'c2' where id = ${A.companies.c2} returning id`));
    expect(ok).toHaveLength(1);
    await share('member', A.members.s1!.member, 'none');
    expect(await names(A, 's1')).toEqual(['c1']);

    // team share
    const team = id();
    await owner(A.id, async (q) => {
      await q(sql`insert into team (id, tenant_id, name) values (${team}, ${A.id}, 't')`);
      await q(sql`insert into team_member (tenant_id, team_id, user_id) values (${A.id}, ${team}, ${A.members.s1!.user})`);
    });
    await share('team', team, 'read');
    expect(await names(A, 's1')).toEqual(['c1', 'c2']);
    await owner(A.id, (q) => q(sql`delete from record_share`));
    // role share
    await share('role', A.roles.sales!, 'read');
    expect(await names(A, 's1')).toEqual(['c1', 'c2']);
    await owner(A.id, (q) => q(sql`delete from record_share`));
    expect(await names(A, 's1')).toEqual(['c1']);
  });

  it('a share in tenant A cannot be used from tenant B', async () => {
    await owner(A.id, (q) => q(sql`insert into record_share (tenant_id, object_id, record_id, grantee_type, grantee_id, access) values (${A.id}, ${A.obj.company}, ${A.companies.c2}, 'member', ${A.members.s1!.member}, 'full')`));
    expect(await names(B, 's1')).toEqual(['c1', 'c2', 'c3']);
    await owner(A.id, (q) => q(sql`delete from record_share`));
  });

  it('currentMember.<attribute> rules (region = my region) on a custom field', async () => {
    await setRule(A, 'sales', A.obj.company, { field: 'region', op: 'eq', ref: 'currentMember.region' });
    await sync.syncObject(A.id, A.obj.company);
    expect(await names(A, 's1')).toEqual(['c1', 'c3']);
    expect(await names(A, 's2')).toEqual(['c2']);
  });

  it('rejects an invalid rule at sync time and leaves existing policies intact', async () => {
    await setRule(A, 'sales', A.obj.company, { field: 'nonexistent', op: 'eq', value: 1 });
    await expect(sync.syncObject(A.id, A.obj.company)).rejects.toThrow(/Unknown field/);
    expect(await names(A, 's1')).toEqual(['c1', 'c3']);
    await setRule(A, 'sales', A.obj.company, { field: 'owner', op: 'eq', ref: 'currentMember.id' });
    await sync.syncObject(A.id, A.obj.company);
  });

  it('private objects: creator only, plus shares; an any-rule role is exempt', async () => {
    await owner(A.id, (q) => q(sql`delete from row_level_rule`));
    await owner(A.id, (q) => q(sql`update object_metadata set is_private = true where id = ${A.obj.company}`));
    await setRule(A, 'admin', A.obj.company, { any: true });
    await sync.syncObject(A.id, A.obj.company);
    expect(await names(A, 's1')).toEqual(['c1']);
    expect(await names(A, 's2')).toEqual(['c2']);
    expect(await names(A, 'admin')).toEqual(['c1', 'c2', 'c3']);
    // manager has no any-rule but outranks sales
    expect(await names(A, 'mgr')).toEqual(['c1', 'c2', 'c3']);
  });

  it('related-record access path: persons are visible through a visible company', async () => {
    await owner(A.id, (q) => q(sql`update object_metadata set is_private = true where id = ${A.obj.person}`));
    await owner(A.id, (q) => q(sql`insert into access_path (tenant_id, object_id, chain) values (${A.id}, ${A.obj.person}, ${JSON.stringify([{ fromField: 'company', toObject: 'company' }])}::jsonb)`));
    await sync.syncObject(A.id, A.obj.person);
    expect(await names(A, 's1', 'person')).toEqual([A.persons.p1!]);
    expect(await names(A, 's2', 'person')).toEqual([A.persons.p2!]);
    // path grants read only
    const upd = await asUser(A, 's1', (q) => q(sql`update person set job_title = 'x' where id = ${A.persons.p1} returning id`));
    expect(upd).toHaveLength(0);
  });

  it('removing all configuration drops the policies', async () => {
    await owner(A.id, async (q) => {
      await q(sql`delete from access_path`);
      await q(sql`delete from row_level_rule`);
      await q(sql`update object_metadata set is_private = false`);
    });
    expect((await sync.syncObject(A.id, A.obj.company)).active).toBe(false);
    expect((await sync.syncObject(A.id, A.obj.person)).active).toBe(false);
    expect(await names(A, 's1')).toEqual(['c1', 'c2', 'c3']);
    const left = await owner(A.id, (q) => q(sql`select count(*)::int as n from rls_compiled`));
    expect(left[0]!.n).toBe(0);
  });
});
