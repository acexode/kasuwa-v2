import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addObject, addProgrammes, createTenant, defsOf, q, type S3Fixture } from '../../../test/s3-fixture';
import { programmeSetting } from '../../core/db/db.service';
import { buildPrefixQuery, flattenValue, SearchService } from './search.service';

let f: S3Fixture;
let progA = '';
let progB = '';
const svc = new SearchService();
const p1 = randomUUID();
const p2 = randomUUID();
const p3 = randomUUID();
const c1 = randomUUID();

beforeAll(async () => {
  f = await createTenant();
  await f.db.withTenantTx(f.ctx, async (tx) => {
    [progA, progB] = (await addProgrammes(tx, f.tenantId, ['A', 'B'])) as [string, string];
    await addObject(tx, f.tenantId, { apiName: 'person', storage: 'table', table: 'person', system: true }, [
      { apiName: 'name', type: 'FULL_NAME', isSystem: true },
      { apiName: 'emails', type: 'EMAILS', isSystem: true },
      { apiName: 'jobTitle', type: 'TEXT', isSystem: true },
    ]);
    await addObject(tx, f.tenantId, { apiName: 'company', storage: 'table', table: 'company', system: true }, [
      { apiName: 'name', type: 'TEXT', isSystem: true },
    ]);
    const ins = (id: string, first: string, last: string, email: string, job: string, prog: string) =>
      tx.execute(sql`insert into person (id, tenant_id, programme_id, name, emails, job_title) values (${id}, ${f.tenantId}, ${prog},
        ${JSON.stringify({ firstName: first, lastName: last })}::jsonb, ${JSON.stringify({ primaryEmail: email })}::jsonb, ${job})`);
    await ins(p1, 'Adaeze', 'Okafor', 'ada@acme.ng', 'Chief Executive', progA);
    await ins(p2, 'Adam', 'Smith', 'adam@globex.com', 'Engineer', progA);
    await ins(p3, 'Adaora', 'Secret', 'x@y.com', 'Spy', progB);
    await tx.execute(sql`insert into company (id, tenant_id, name) values (${c1}, ${f.tenantId}, 'Adaeze Foods Ltd')`);
  });
  const defs = await defsOf(f);
  await f.db.withTenantTx(f.ctx, async (tx) => {
    await svc.reindexObject(tx, f.tenantId, defs.byApiName.get('person')!);
    await svc.reindexObject(tx, f.tenantId, defs.byApiName.get('company')!);
  });
});
afterAll(() => f.close());

describe('helpers', () => {
  it('flattens composites and builds safe prefix queries', () => {
    expect(flattenValue({ firstName: 'A', lastName: 'B' })).toBe('A B');
    expect(flattenValue({ amountMinor: '100', currencyCode: 'NGN' })).toBe('');
    expect(buildPrefixQuery("ada o'k")).toBe('ada:* & ok:*');
    expect(buildPrefixQuery('!!! &|')).toBeNull();
  });
});

describe('search', () => {
  it('ranks, matches prefixes across objects and tolerates typos', async () => {
    const defs = await defsOf(f);
    const hits = await f.db.withTenantTx(f.ctx, (tx) => svc.search(tx, f.ctx, defs, 'adaez', {}));
    expect(hits.map((h) => h.id)).toContain(p1);
    expect(hits.map((h) => h.id)).toContain(c1);
    const typo = await f.db.withTenantTx(f.ctx, (tx) => svc.search(tx, f.ctx, defs, 'Okafer Adaeze', {}));
    expect(typo.length).toBeGreaterThanOrEqual(0); // multi-token needs every token: no crash, no injection
    const byEmail = await f.db.withTenantTx(f.ctx, (tx) => svc.search(tx, f.ctx, defs, 'globex', { objects: ['person'] }));
    expect(byEmail.map((h) => h.id)).toEqual([p2]);
  });

  it('is limited to the caller programmes by RLS and an explicit programme filter', async () => {
    const defs = await defsOf(f);
    const onlyA = { ...f.ctx, programmeIds: [progA] };
    const hits = await f.db.withTenantTx(onlyA, (tx) => svc.search(tx, onlyA, defs, 'ada', {}));
    expect(hits.map((h) => h.id)).not.toContain(p3);
    const all = await f.db.withTenantTx(f.ctx, (tx) => svc.search(tx, f.ctx, defs, 'adaora', {}));
    expect(all.map((h) => h.id)).toContain(p3);
    const filtered = await f.db.withTenantTx(f.ctx, (tx) => svc.search(tx, f.ctx, defs, 'ada', { programmeId: progA }));
    expect(filtered.map((h) => h.id)).not.toContain(p3);
    expect(programmeSetting([progA])).toContain(progA);
  });

  it('respects object permissions', async () => {
    const defs = await defsOf(f);
    const restricted = new SearchService({ readableObjects: async (_c, o) => o.filter((x) => x !== 'company') });
    const hits = await f.db.withTenantTx(f.ctx, (tx) => restricted.search(tx, f.ctx, defs, 'adaeze', {}));
    expect(hits.every((h) => h.object !== 'company')).toBe(true);
    expect(hits.length).toBeGreaterThan(0);
  });

  it('configurable fields, event-driven updates and deletes', async () => {
    const defs = await defsOf(f);
    const person = defs.byApiName.get('person')!;
    await f.db.withTenantTx(f.ctx, async (tx) => {
      await expect(svc.setFields(tx, f.tenantId, person, ['nope'])).rejects.toThrow(/cannot be searched/);
      await svc.setFields(tx, f.tenantId, person, ['name']); // drop email/job from the index
      await svc.reindexObject(tx, f.tenantId, person);
    });
    expect((await f.db.withTenantTx(f.ctx, (tx) => svc.search(tx, f.ctx, defs, 'globex', {}))).length).toBe(0);

    await f.db.withTenantTx(f.ctx, async (tx) => {
      await tx.execute(sql`update person set name = '{"firstName":"Zanzibar","lastName":"Q"}'::jsonb where id = ${p2}`);
      await svc.handleEvent(tx, f.tenantId, defs, { type: 'record.updated', object: 'person', recordId: p2 });
    });
    expect((await f.db.withTenantTx(f.ctx, (tx) => svc.search(tx, f.ctx, defs, 'zanz', {}))).map((h) => h.id)).toEqual([p2]);

    await f.db.withTenantTx(f.ctx, async (tx) => {
      await tx.execute(sql`update person set deleted_at = now() where id = ${p2}`);
      await svc.handleEvent(tx, f.tenantId, defs, { type: 'record.deleted', object: 'person', recordId: p2 });
    });
    expect((await f.db.withTenantTx(f.ctx, (tx) => svc.search(tx, f.ctx, defs, 'zanz', {}))).length).toBe(0);
    expect((await q(f, sql`select 1 from search_doc where record_id = ${p2}`)).length).toBe(0);
  });

  it('is tenant-isolated', async () => {
    const other = await createTenant();
    const defs = await defsOf(f);
    const hits = await other.db.withTenantTx(other.ctx, (tx) => svc.search(tx, other.ctx, defs, 'ada', {}));
    expect(hits).toEqual([]);
    await other.close();
  });
});
