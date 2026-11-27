import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '@kasuwa/shared';
import { DbService, row, rows } from '../src/core/db/db.service';
import { getRequestContext, runWithContext, systemContext } from '../src/core/request-context/request-context';
import { addProgramme, signup, startApp } from './helpers/app';

let app: NestExpressApplication;
let dbs: DbService;

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
});
afterAll(async () => {
  await app.close();
});

describe('row-level security', () => {
  it('runtime role is NOBYPASSRLS and owns no tables', async () => {
    const r = await row<{ rolbypassrls: boolean; rolsuper: boolean }>(dbs.db, sql`select rolbypassrls, rolsuper from pg_roles where rolname = current_user`);
    expect(r).toEqual({ rolbypassrls: false, rolsuper: false });
    const owned = await rows(dbs.db, sql`select 1 from pg_tables where schemaname = 'public' and tableowner = current_user`);
    expect(owned).toHaveLength(0);
  });

  it('every table with tenant_id has RLS enabled and a policy', async () => {
    const missing = await rows<{ relname: string }>(
      dbs.db,
      sql`select c.relname from pg_class c
          join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
          where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace
            and (not c.relrowsecurity or not exists (select 1 from pg_policy p where p.polrelid = c.oid))`,
    );
    expect(missing.map((m) => m.relname)).toEqual([]);
  });

  it('without tenant settings no tenant rows are visible or writable', async () => {
    const a = await signup(app);
    expect(await rows(dbs.db, sql`select id from company`)).toHaveLength(0);
    expect(await rows(dbs.db, sql`select id from tenant_member`)).toHaveLength(0);
    await expect(
      dbs.db.execute(sql`insert into company (id, tenant_id, name) values (${uuidv7()}, ${a.tenantId}, 'x')`),
    ).rejects.toThrow();
  });

  it('a tenant transaction only sees its own rows, and cannot write into another tenant', async () => {
    const a = await signup(app);
    const b = await signup(app);
    const ctxA = systemContext(a.tenantId);
    await dbs.withTenantTx(ctxA, (tx) => tx.execute(sql`insert into company (id, tenant_id, programme_id, name) values (${uuidv7()}, ${a.tenantId}, ${a.programmeId}, 'A-co')`));
    const seenByB = await dbs.withTenantTx(systemContext(b.tenantId), (tx) => rows(tx, sql`select name from company`));
    expect(seenByB).toHaveLength(0);
    await expect(
      dbs.withTenantTx(systemContext(b.tenantId), (tx) => tx.execute(sql`insert into company (id, tenant_id, name) values (${uuidv7()}, ${a.tenantId}, 'evil')`)),
    ).rejects.toThrow();
    // updates/deletes across tenants affect nothing
    const upd = await dbs.withTenantTx(systemContext(b.tenantId), (tx) => tx.execute(sql`update company set name = 'hacked'`));
    expect(upd.rowCount).toBe(0);
  });

  it('programme visibility is enforced in the database', async () => {
    const a = await signup(app);
    const p2 = await addProgramme(app, a.tenantId);
    const ctx = systemContext(a.tenantId);
    const [id1, id2, idShared] = [uuidv7(), uuidv7(), uuidv7()];
    await dbs.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`insert into company (id, tenant_id, programme_id, name) values (${id1}, ${a.tenantId}, ${a.programmeId}, 'P1')`);
      await tx.execute(sql`insert into company (id, tenant_id, programme_id, name) values (${id2}, ${a.tenantId}, ${p2}, 'P2')`);
      await tx.execute(sql`insert into company (id, tenant_id, programme_id, name) values (${idShared}, ${a.tenantId}, null, 'Shared')`);
    });
    const names = async (ids: string[] | '*') =>
      (await dbs.withTenantTx({ ...ctx, programmeIds: ids }, (tx) => rows<{ name: string }>(tx, sql`select name from company order by name`))).map((r) => r.name);
    expect(await names('*')).toEqual(['P1', 'P2', 'Shared']);
    expect(await names([a.programmeId])).toEqual(['P1', 'Shared']);
    expect(await names([p2])).toEqual(['P2', 'Shared']);
    expect(await names([])).toEqual(['Shared']);
    // cannot insert into a programme you cannot see
    await expect(
      dbs.withTenantTx({ ...ctx, programmeIds: [a.programmeId] }, (tx) => tx.execute(sql`insert into company (id, tenant_id, programme_id, name) values (${uuidv7()}, ${a.tenantId}, ${p2}, 'no')`)),
    ).rejects.toThrow();
  });

  it('users can read only their own memberships before choosing a tenant', async () => {
    const a = await signup(app);
    await signup(app);
    const mine = await dbs.withUserTx(a.userId, (tx) => rows(tx, sql`select tenant_id from tenant_member`));
    expect(mine).toHaveLength(1);
  });

  it('getRequestContext works inside runWithContext', async () => {
    const ctx = systemContext(uuidv7());
    expect(runWithContext(ctx, () => getRequestContext().tenantId)).toBe(ctx.tenantId);
    expect(() => getRequestContext()).toThrow(/No RequestContext/);
  });
});
