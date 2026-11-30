import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DbService, row, rows, type Tx } from '../../src/core/db/db.service';
import { MaintenanceService } from '../../src/core/maintenance/maintenance.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let t: TestTenant;
let u: TestTenant; // second tenant
let A: ReturnType<typeof api>;
let dbs: DbService;

type Q = ReturnType<typeof sql>;
const run = <T>(tenant: TestTenant, fn: (tx: Tx) => Promise<T>) => dbs.withTenantTx(systemContext(tenant.tenantId), fn);
const n = (tenant: TestTenant, text: Q) => run(tenant, async (x) => Number((await row<{ n: string }>(x, text))!.n));

type Fixture = { company: string; noteOnly: string; noteShared: string; person: string; task: string; attachment: string; file: string; msg: string; event: string };

async function seed(tenant: TestTenant, company: string, person: string): Promise<Fixture> {
  return run(tenant, async (tx) => {
    const id = async (q: Q) => (await row<{ id: string }>(tx, q))!.id;
    const tid = tenant.tenantId;
    const noteOnly = await id(sql`insert into note (tenant_id, title) values (${tid}, 'only company') returning id`);
    const noteShared = await id(sql`insert into note (tenant_id, title) values (${tid}, 'company and person') returning id`);
    const task = await id(sql`insert into task (tenant_id, title) values (${tid}, 'follow up') returning id`);
    await tx.execute(sql`insert into note_target (tenant_id, note_id, target_object, target_id) values
      (${tid}, ${noteOnly}, 'company', ${company}), (${tid}, ${noteShared}, 'company', ${company}), (${tid}, ${noteShared}, 'person', ${person})`);
    await tx.execute(sql`insert into task_target (tenant_id, task_id, target_object, target_id) values (${tid}, ${task}, 'company', ${company})`);
    const attachment = await id(sql`insert into attachment (tenant_id, name, full_path, target_object, target_id) values (${tid}, 'a.pdf', ${`k/${company}`}, 'company', ${company}) returning id`);
    const file = await id(sql`insert into stored_file (tenant_id, storage_key, name, mime_type, size, attachment_id) values (${tid}, ${`k/${company}`}, 'a.pdf', 'application/pdf', 1, ${attachment}) returning id`);
    await tx.execute(sql`insert into timeline_activity (tenant_id, name, target_object, target_id) values (${tid}, 'company.created', 'company', ${company})`);
    await tx.execute(sql`insert into timeline_activity (tenant_id, name, target_object, target_id, linked_object, linked_id, linked_cached_name) values (${tid}, 'note.linked', 'person', ${person}, 'company', ${company}, 'Co')`);
    const thread = await id(sql`insert into message_thread (tenant_id, subject) values (${tid}, 's') returning id`);
    const msg = await id(sql`insert into message (tenant_id, thread_id, subject) values (${tid}, ${thread}, 's') returning id`);
    await tx.execute(sql`insert into message_record_link (tenant_id, message_id, object, record_id) values (${tid}, ${msg}, 'company', ${company})`);
    const event = await id(sql`insert into calendar_event (tenant_id, title, starts_at, ends_at) values (${tid}, 'meet', now(), now() + interval '1 hour') returning id`);
    await tx.execute(sql`insert into calendar_event_record_link (tenant_id, event_id, object, record_id) values (${tid}, ${event}, 'company', ${company})`);
    return { company, noteOnly, noteShared, person, task, attachment, file, msg, event };
  });
}

const links = (tenant: TestTenant, f: Fixture) => run(tenant, async (tx) => {
  const c = async (q: Q) => Number((await row<{ n: string }>(tx, q))!.n);
  return {
    noteTargets: await c(sql`select count(*)::text n from note_target where target_id = ${f.company}`),
    taskTargets: await c(sql`select count(*)::text n from task_target where target_id = ${f.company}`),
    attachments: await c(sql`select count(*)::text n from attachment where target_id = ${f.company}`),
    timeline: await c(sql`select count(*)::text n from timeline_activity where target_id = ${f.company}`),
    email: await c(sql`select count(*)::text n from message_record_link where record_id = ${f.company}`),
    meeting: await c(sql`select count(*)::text n from calendar_event_record_link where record_id = ${f.company}`),
  };
});

const CLEAN = { noteTargets: 0, taskTargets: 0, attachments: 0, timeline: 0, email: 0, meeting: 0 };
const FULL = { noteTargets: 2, taskTargets: 1, attachments: 1, timeline: 1, email: 1, meeting: 1 };

const trashed = (tenant: TestTenant, table: 'note' | 'task', id: string) =>
  run(tenant, async (tx) => (await row<{ deleted_at: string | null }>(tx, sql`select deleted_at from ${sql.identifier(table)} where id = ${id}`))!.deleted_at !== null);

const mk = async (name: string) => {
  const company = (await A.post('/records/company', { name })).body.data.id as string;
  const person = (await A.post('/records/person', { name: { firstName: 'P', lastName: name } })).body.data.id as string;
  return { company, person };
};

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W8A Links');
  u = await signup(app, 'W8A Other');
  A = api(app, t.token, t.slug);
  dbs = app.get(DbService);
});
afterAll(async () => { await app?.close(); });

describe('permanent delete clears polymorphic links', () => {
  it('removes links, files, timeline and trashes orphaned notes/tasks; keeps shared notes', async () => {
    const { company, person } = await mk('Destroy Co');
    const f = await seed(t, company, person);
    expect(await links(t, f)).toEqual(FULL);

    expect((await A.delete(`/records/company/${company}?hard=true`)).status).toBe(204);

    expect(await links(t, f)).toEqual(CLEAN);
    expect(await trashed(t, 'note', f.noteOnly)).toBe(true);
    expect(await trashed(t, 'task', f.task)).toBe(true);
    expect(await trashed(t, 'note', f.noteShared)).toBe(false);
    expect(await n(t, sql`select count(*)::text n from note_target where note_id = ${f.noteShared} and target_object = 'person' and target_id = ${f.person}`)).toBe(1);
    expect(await n(t, sql`select count(*)::text n from stored_file where id = ${f.file} and deleted_at is not null`)).toBe(1);
    // an entry on another record keeps its cached name but loses the dangling id
    const kept = await run(t, (tx) => row<{ linked_id: string | null; linked_cached_name: string }>(tx, sql`select linked_id, linked_cached_name from timeline_activity where target_id = ${person}`));
    expect(kept).toEqual({ linked_id: null, linked_cached_name: 'Co' });
    // the shared event and message themselves stay
    expect(await n(t, sql`select count(*)::text n from calendar_event where id = ${f.event}`)).toBe(1);
    expect(await n(t, sql`select count(*)::text n from message where id = ${f.msg}`)).toBe(1);
  });

  it('soft delete then restore keeps every link', async () => {
    const { company, person } = await mk('Trash Co');
    const f = await seed(t, company, person);
    expect((await A.delete(`/records/company/${company}`)).status).toBe(204);
    expect(await links(t, f)).toEqual(FULL);
    expect(await trashed(t, 'note', f.noteOnly)).toBe(false);
    expect((await A.post(`/records/company/${company}/restore`)).status).toBe(200);
    expect(await links(t, f)).toEqual(FULL);
    expect(await trashed(t, 'note', f.noteOnly)).toBe(false);
  });

  it('the trash purge cleans up too', async () => {
    const { company, person } = await mk('Purge Co');
    const f = await seed(t, company, person);
    await A.delete(`/records/company/${company}`);
    await run(t, (tx) => tx.execute(sql`update company set deleted_at = now() - interval '40 days' where id = ${company}`));
    await app.get(MaintenanceService).purgeTrash({ tenantId: t.tenantId });
    expect(await n(t, sql`select count(*)::text n from company where id = ${company}`)).toBe(0);
    expect(await links(t, f)).toEqual(CLEAN);
    expect(await trashed(t, 'note', f.noteOnly)).toBe(true);
    expect(await trashed(t, 'note', f.noteShared)).toBe(false);
  });

  it('a record under legal hold is not destroyed and keeps its links (also in the purge)', async () => {
    const { company, person } = await mk('Held Co');
    const f = await seed(t, company, person);
    const hold = await A.post('/compliance/legal-holds', { name: 'Hold', scopeType: 'RECORD', targetObject: 'company', targetId: company });
    expect(hold.status).toBe(201);
    expect((await A.delete(`/records/company/${company}?hard=true`)).status).toBe(422);
    expect(await links(t, f)).toEqual(FULL);
    expect(await trashed(t, 'note', f.noteOnly)).toBe(false);
    expect(await n(t, sql`select count(*)::text n from stored_file where id = ${f.file} and deleted_at is null`)).toBe(1);
    // purge path: trash it by SQL (the API refuses) and backdate
    await run(t, (tx) => tx.execute(sql`update company set deleted_at = now() - interval '40 days' where id = ${company}`));
    await app.get(MaintenanceService).purgeTrash({ tenantId: t.tenantId });
    expect(await n(t, sql`select count(*)::text n from company where id = ${company}`)).toBe(1);
    expect(await links(t, f)).toEqual(FULL);
  });

  it('never touches another tenant that holds rows with the same target id', async () => {
    const { company, person } = await mk('Iso Co');
    const f = await seed(t, company, person);
    const g = await seed(u, company, person); // no FK, so the same uuids are legal in tenant B
    expect((await A.delete(`/records/company/${company}?hard=true`)).status).toBe(204);
    expect(await links(t, f)).toEqual(CLEAN);
    expect(await links(u, g)).toEqual(FULL);
    expect(await trashed(u, 'note', g.noteOnly)).toBe(false);
    expect(await trashed(u, 'task', g.task)).toBe(false);
  });
});

describe('merge moves emails and meetings', () => {
  it('re-points message and calendar links, tolerating a link both records share', async () => {
    const mkPerson = async (ln: string) => (await A.post('/records/person', { name: { firstName: 'M', lastName: ln } })).body.data.id as string;
    const survivor = await mkPerson('Survivor');
    const loser = await mkPerson('Loser');
    const ids = await run(t, async (tx) => {
      const id = async (q: Q) => (await row<{ id: string }>(tx, q))!.id;
      const thread = await id(sql`insert into message_thread (tenant_id) values (${t.tenantId}) returning id`);
      const msg = () => id(sql`insert into message (tenant_id, thread_id) values (${t.tenantId}, ${thread}) returning id`);
      const ev = () => id(sql`insert into calendar_event (tenant_id, title, starts_at, ends_at) values (${t.tenantId}, 'e', now(), now() + interval '1 hour') returning id`);
      const mOnly = await msg(); const mShared = await msg(); const eOnly = await ev(); const eShared = await ev();
      const cfg = [['message_record_link', 'message_id', mOnly, mShared], ['calendar_event_record_link', 'event_id', eOnly, eShared]] as const;
      for (const [tbl, fk, only, shared] of cfg) {
        await tx.execute(sql`insert into ${sql.raw(tbl)} (tenant_id, ${sql.raw(fk)}, object, record_id) values
          (${t.tenantId}, ${only}, 'person', ${loser}), (${t.tenantId}, ${shared}, 'person', ${loser}), (${t.tenantId}, ${shared}, 'person', ${survivor})`);
      }
      return { mOnly, mShared, eOnly, eShared };
    });
    const res = await A.post('/records/person/merge', { survivorId: survivor, mergeIds: [loser] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const q = (tbl: string, fk: string, rec: string) =>
      run(t, async (tx) => (await rows<{ k: string }>(tx, sql`select ${sql.raw(fk)}::text k from ${sql.raw(tbl)} where object = 'person' and record_id = ${rec}`)).map((r) => r.k).sort());
    expect(await q('message_record_link', 'message_id', loser)).toEqual([]);
    expect(await q('message_record_link', 'message_id', survivor)).toEqual([ids.mOnly, ids.mShared].sort());
    expect(await q('calendar_event_record_link', 'event_id', loser)).toEqual([]);
    expect(await q('calendar_event_record_link', 'event_id', survivor)).toEqual([ids.eOnly, ids.eShared].sort());
  });
});
