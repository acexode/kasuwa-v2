import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addObject, createTenant, defsOf, q, type S3Fixture } from '../../../test/s3-fixture';
import { DedupService } from './dedup.service';
import { normalizeEmail, normalizeName, normalizePhone } from './normalise';

let f: S3Fixture;
const svc = new DedupService();
const ids = { a: randomUUID(), b: randomUUID(), c: randomUUID(), d: randomUUID(), co1: randomUUID(), co2: randomUUID() };

beforeAll(async () => {
  f = await createTenant();
  await f.db.withTenantTx(f.ctx, async (tx) => {
    await addObject(tx, f.tenantId, { apiName: 'company', storage: 'table', table: 'company', system: true }, [
      { apiName: 'name', type: 'TEXT', isSystem: true },
      { apiName: 'employees', type: 'NUMBER', isSystem: true },
    ]);
    await addObject(tx, f.tenantId, { apiName: 'person', storage: 'table', table: 'person', system: true }, [
      { apiName: 'name', type: 'FULL_NAME', isSystem: true },
      { apiName: 'emails', type: 'EMAILS', isSystem: true },
      { apiName: 'phones', type: 'PHONES', isSystem: true },
      { apiName: 'jobTitle', type: 'TEXT', isSystem: true },
      { apiName: 'companyId', type: 'RELATION', isSystem: true, relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } },
      { apiName: 'tier', type: 'TEXT' },
    ]);
    await tx.execute(sql`insert into company (id, tenant_id, name) values (${ids.co1}, ${f.tenantId}, 'Acme'), (${ids.co2}, ${f.tenantId}, 'Globex')`);
    const ins = (id: string, first: string, last: string, email: string | null, phone: string | null, extra: { job?: string; co?: string; tier?: string } = {}) =>
      tx.execute(sql`insert into person (id, tenant_id, name, emails, phones, job_title, company_id, custom) values (${id}, ${f.tenantId},
        ${JSON.stringify({ firstName: first, lastName: last })}::jsonb, ${email ? JSON.stringify({ primaryEmail: email }) : null}::jsonb,
        ${phone ? JSON.stringify({ primaryPhoneNumber: phone }) : null}::jsonb, ${extra.job ?? null}, ${extra.co ?? null},
        ${JSON.stringify(extra.tier ? { tier: extra.tier } : {})}::jsonb)`);
    await ins(ids.a, 'Adaeze', 'Okafor', 'Ada.Okafor@Example.com', '08031234567', { job: 'CEO', co: ids.co1 });
    await ins(ids.b, 'Adaeze', 'Okafor', 'ada.okafor@example.com ', null, { co: ids.co2, tier: 'gold' });
    await ins(ids.c, 'Chidi', 'Eze', null, '+234 803 123 4567');
    await ins(ids.d, 'Adaeze', 'Okafur', null, null);
    // activity on the duplicate
    const noteId = randomUUID();
    const taskId = randomUUID();
    await tx.execute(sql`insert into note (id, tenant_id) values (${noteId}, ${f.tenantId})`);
    await tx.execute(sql`insert into note_target (tenant_id, note_id, target_object, target_id) values
      (${f.tenantId}, ${noteId}, 'person', ${ids.b}), (${f.tenantId}, ${noteId}, 'person', ${ids.a})`);
    await tx.execute(sql`insert into task (id, tenant_id, title) values (${taskId}, ${f.tenantId}, 'Call')`);
    await tx.execute(sql`insert into task_target (tenant_id, task_id, target_object, target_id) values (${f.tenantId}, ${taskId}, 'person', ${ids.b})`);
    await tx.execute(sql`insert into attachment (tenant_id, name, target_object, target_id) values (${f.tenantId}, 'f.pdf', 'person', ${ids.b})`);
    await tx.execute(sql`insert into timeline_activity (tenant_id, name, target_object, target_id) values (${f.tenantId}, 'note.created', 'person', ${ids.b})`);
  });
});
afterAll(() => f.close());

describe('normalisers', () => {
  it('normalises phones, emails and names', () => {
    expect(normalizePhone('0803 123 4567')).toBe('+2348031234567');
    expect(normalizePhone('+234 (803) 123-4567')).toBe('+2348031234567');
    expect(normalizePhone('8031234567')).toBe('+2348031234567');
    expect(normalizePhone('00447911123456')).toBe('+447911123456');
    expect(normalizePhone('')).toBeNull();
    expect(normalizeEmail('  A@B.COM ')).toBe('a@b.com');
    expect(normalizeName('Ádaeze  O\'Kafor-Eze')).toBe('adaeze o kafor eze');
  });
  it('SQL and TypeScript phone normalisation agree', async () => {
    for (const p of ['0803 123 4567', '+234 803 123 4567', '8031234567', '00447911123456', '12345', '', '234-803-123-4567']) {
      const [r] = await q<{ v: string | null }>(f, sql`select kasuwa_norm_phone(${p}) as v`);
      expect(r!.v, p).toBe(normalizePhone(p));
    }
  });
});

describe('duplicate detection', () => {
  it('matches exactly on normalised email and phone, and fuzzily on names', async () => {
    const defs = await defsOf(f);
    const hits = await f.db.withTenantTx(f.ctx, (tx) =>
      svc.findDuplicates(tx, defs, 'person', {
        name: { firstName: 'Adaeze', lastName: 'Okafor' },
        emails: { primaryEmail: 'ADA.OKAFOR@example.com' },
        phones: { primaryPhoneNumber: '+2348031234567' },
      }),
    );
    const by = Object.fromEntries(hits.map((h) => [h.id, h]));
    expect(by[ids.a]!.score).toBe(1);
    expect(by[ids.b]!.matchedOn).toContain('emails.primaryEmail');
    expect(by[ids.c]!.matchedOn).toContain('phones.primaryPhoneNumber'); // 0803... == +234 803...
    expect(by[ids.d]!.matchedOn.some((m) => m.endsWith('(similar)'))).toBe(true); // Okafur ~ Okafor
    expect(by[ids.d]!.score).toBeLessThan(1);
  });

  it('does not match unrelated records and skips incomplete criteria', async () => {
    const defs = await defsOf(f);
    const hits = await f.db.withTenantTx(f.ctx, (tx) =>
      svc.findDuplicates(tx, defs, 'person', { name: { firstName: 'Zed', lastName: 'Zulu' } }),
    );
    expect(hits).toEqual([]);
    const none = await f.db.withTenantTx(f.ctx, (tx) => svc.findDuplicates(tx, defs, 'person', {}));
    expect(none).toEqual([]);
  });

  it('warns on create and finds duplicates of an existing record', async () => {
    const defs = await defsOf(f);
    const warn = await f.db.withTenantTx(f.ctx, (tx) => svc.warnOnCreate(tx, defs, 'person', { emails: { primaryEmail: 'ada.okafor@example.com' } }));
    expect(warn.hasDuplicates).toBe(true);
    const of = await f.db.withTenantTx(f.ctx, (tx) => svc.findDuplicatesOfRecord(tx, defs, 'person', ids.a));
    expect(of.map((m) => m.id)).toContain(ids.b);
    expect(of.map((m) => m.id)).not.toContain(ids.a);
  });

  it('honours per-object criteria', async () => {
    const defs = await defsOf(f);
    const person = defs.byApiName.get('person')!;
    const custom = { ...person, duplicateCriteria: [['jobTitle']] };
    const copy = { ...defs, byApiName: new Map(defs.byApiName).set('person', custom) };
    const hits = await f.db.withTenantTx(f.ctx, (tx) => svc.findDuplicates(tx, copy, 'person', { jobTitle: 'ceo' }));
    expect(hits.map((h) => h.id)).toEqual([ids.a]);
  });
});

describe('merge', () => {
  it('merges with field priority, re-parents activity, soft-deletes the loser and logs it', async () => {
    const defs = await defsOf(f);
    const out = await f.db.withTenantTx(f.ctx, (tx) =>
      svc.merge(tx, f.ctx, defs, 'person', { survivorId: ids.a, mergeIds: [ids.b], fieldPriority: { companyId: ids.b } }),
    );
    expect(out.changedFields.sort()).toEqual(['companyId', 'tier']);

    const [a] = await q<{ company_id: string; custom: { tier?: string }; job_title: string }>(f, sql`select company_id, custom, job_title from person where id = ${ids.a}`);
    expect(a).toMatchObject({ company_id: ids.co2, job_title: 'CEO' }); // explicit priority wins; survivor kept job
    expect(a!.custom.tier).toBe('gold'); // survivor was empty: filled from the merged record
    const [b] = await q<{ deleted_at: string | null }>(f, sql`select deleted_at from person where id = ${ids.b}`);
    expect(b!.deleted_at).not.toBeNull();

    // notes unioned without duplicating the link; tasks, attachments, timeline moved
    expect((await q(f, sql`select 1 from note_target where target_id = ${ids.a}`)).length).toBe(1);
    expect((await q(f, sql`select 1 from note_target where target_id = ${ids.b}`)).length).toBe(0);
    expect((await q(f, sql`select 1 from task_target where target_id = ${ids.a}`)).length).toBe(1);
    expect((await q(f, sql`select 1 from attachment where target_id = ${ids.a}`)).length).toBe(1);
    expect((await q(f, sql`select 1 from timeline_activity where target_id = ${ids.a} and name = 'note.created'`)).length).toBe(1);
    expect((await q(f, sql`select 1 from timeline_activity where target_id = ${ids.a} and name = 'person.merged'`)).length).toBe(1);
    expect((await q(f, sql`select 1 from merge_log where survivor_id = ${ids.a}`)).length).toBe(1);
    expect((await q(f, sql`select 1 from outbox_event where type = 'record.deleted' and record_id = ${ids.b}`)).length).toBe(1);
  });

  it('re-parents relations that point at the merged record, and validates input', async () => {
    const defs = await defsOf(f);
    await f.db.withTenantTx(f.ctx, async (tx) => {
      await tx.execute(sql`insert into opportunity (tenant_id, name, company_id) values (${f.tenantId}, 'Deal', ${ids.co2})`);
    });
    // opportunity has no metadata in this tenant; relation re-parenting is driven by metadata, so add it
    await f.db.withTenantTx(f.ctx, (tx) =>
      addObject(tx, f.tenantId, { apiName: 'opportunity', storage: 'table', table: 'opportunity', system: true }, [
        { apiName: 'companyId', type: 'RELATION', isSystem: true, relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } },
      ]),
    );
    const defs2 = await defsOf(f);
    const out = await f.db.withTenantTx(f.ctx, (tx) => svc.merge(tx, f.ctx, defs2, 'company', { survivorId: ids.co1, mergeIds: [ids.co2] }));
    expect(out.relinked['opportunity.companyId']).toBe(1);
    expect(out.relinked['person.companyId']).toBe(2); // includes the soft-deleted person
    const [p] = await q<{ company_id: string }>(f, sql`select company_id from person where id = ${ids.a}`);
    expect(p!.company_id).toBe(ids.co1);

    await expect(f.db.withTenantTx(f.ctx, (tx) => svc.merge(tx, f.ctx, defs, 'person', { survivorId: ids.a, mergeIds: [ids.a] }))).rejects.toThrow(/Nothing to merge/);
    await expect(f.db.withTenantTx(f.ctx, (tx) => svc.merge(tx, f.ctx, defs, 'person', { survivorId: ids.a, mergeIds: [ids.c], fieldPriority: { tier: ids.d } }))).rejects.toThrow(/outside the merge/);
  });

  it('is tenant-isolated', async () => {
    const other = await createTenant();
    const defs = await defsOf(f);
    await other.db.withTenantTx(other.ctx, async (tx) => {
      await expect(svc.merge(tx, other.ctx, defs, 'person', { survivorId: ids.a, mergeIds: [ids.c] })).rejects.toThrow(/not found/);
    });
    await other.close();
  });
});
