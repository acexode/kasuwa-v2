import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DbService, row, type Tx } from '../../src/core/db/db.service';
import { MaintenanceService } from '../../src/core/maintenance/maintenance.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { LegalHoldService } from '../../src/modules/compliance/legal-hold.service';
import { FilesService } from '../../src/modules/files/files.service';
import { LocalDiskStorage, STORAGE_DRIVER, type StorageDriver } from '../../src/modules/files/storage';
import { StorageSweepService } from '../../src/modules/files/storage-sweep.service';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let t: TestTenant;
let u: TestTenant;
let A: ReturnType<typeof api>;
let dbs: DbService;
let dir: string;
let disk: LocalDiskStorage;
let failKeys: Set<string>;
let sweeper: StorageSweepService;
let legal: LegalHoldService;

type Q = ReturnType<typeof sql>;
const run = <T>(tenant: TestTenant, fn: (tx: Tx) => Promise<T>) => dbs.withTenantTx(systemContext(tenant.tenantId), fn);

/** Storage that can be told to fail on a key, to prove retry and isolation. */
const flaky = (inner: StorageDriver): StorageDriver => ({
  put: (k, d, m) => inner.put(k, d, m),
  get: (k) => inner.get(k),
  exists: (k) => inner.exists(k),
  presignedUrl: (k, o) => inner.presignedUrl(k, o),
  delete: async (k) => { if (failKeys.has(k)) throw new Error('storage unavailable'); return inner.delete(k); },
});

/** Inserts a stored file with a real blob. `ageHours` backdates the delete; null leaves the row live. */
async function mkFile(tenant: TestTenant, o: { ageHours: number | null; key?: string; blob?: boolean; attachmentId?: string; origin?: { object: string; id: string }; purgeNow?: boolean; size?: number }) {
  const key = o.key ?? `${tenant.tenantId}/${randomUUID()}/f.txt`;
  if (o.blob !== false) await disk.put(key, Buffer.from('hello'));
  const id = (await run(tenant, (tx) => row<{ id: string }>(tx, sql`
    insert into stored_file (tenant_id, storage_key, name, mime_type, size, attachment_id, origin_object, origin_id, purge_now, deleted_at)
    values (${tenant.tenantId}, ${key}, 'f.txt', 'text/plain', ${o.size ?? 5}, ${o.attachmentId ?? null}, ${o.origin?.object ?? null}, ${o.origin?.id ?? null}, ${o.purgeNow ?? false},
      ${o.ageHours === null ? null : sql`now() - make_interval(hours => ${o.ageHours})`}) returning id`)))!.id;
  return { id, key };
}
const state = (tenant: TestTenant, id: string) => run(tenant, (tx) => row<{ purged_at: string | null; purge_error: string | null; purge_attempts: number; purge_next_at: string | null }>(tx, sql`select purged_at, purge_error, purge_attempts, purge_next_at from stored_file where id = ${id}`));
const retryNow = (tenant: TestTenant, id: string) => run(tenant, (tx) => tx.execute(sql`update stored_file set purge_next_at = null where id = ${id}`));

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kasuwa-w8b-'));
  failKeys = new Set();
  disk = new LocalDiskStorage(dir);
  app = await startApp();
  t = await signup(app, 'W8B Sweep');
  u = await signup(app, 'W8B Other');
  A = api(app, t.token, t.slug);
  dbs = app.get(DbService);
  legal = app.get(LegalHoldService);
  sweeper = new StorageSweepService(dbs, flaky(disk));
  sweeper.addHoldGuard((tx, f) => legal.isFileHeld(tx, f));
});
afterAll(async () => {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
});

describe('storage sweep', () => {
  it('is wired into the app and holds guard it', () => {
    expect(app.get(StorageSweepService)).toBeInstanceOf(StorageSweepService);
    expect(sweeper.graceHours).toBe(24);
  });

  it('deletes the blob after the grace period and not before', async () => {
    const young = await mkFile(t, { ageHours: 2 });
    const old = await mkFile(t, { ageHours: 30, size: 7 });
    const live = await mkFile(t, { ageHours: null });
    const r = await sweeper.sweepTenant(t.tenantId);
    expect(r).toMatchObject({ deleted: 1, bytesFreed: 7, failed: 0 });
    expect(await disk.exists(old.key)).toBe(false);
    expect((await state(t, old.id))!.purged_at).not.toBeNull();
    expect(await disk.exists(young.key)).toBe(true);
    expect((await state(t, young.id))!.purged_at).toBeNull();
    expect(await disk.exists(live.key)).toBe(true);
    // The grace period is configurable.
    expect((await sweeper.sweepTenant(t.tenantId, { graceHours: 1 })).deleted).toBe(1);
    expect(await disk.exists(young.key)).toBe(false);
    expect(await disk.exists(live.key)).toBe(true);
  });

  it('an erasure-driven delete skips the grace period (purge_now)', async () => {
    const erased = await mkFile(t, { ageHours: 0, purgeNow: true });
    const normal = await mkFile(t, { ageHours: 0 });
    await sweeper.sweepTenant(t.tenantId);
    expect(await disk.exists(erased.key)).toBe(false);
    expect(await disk.exists(normal.key)).toBe(true);
  });

  it('FilesService.remove (used by DSAR erasure) deletes now, flags purge_now and honours holds', async () => {
    const files = app.get(FilesService);
    const storage = app.get<StorageDriver>(STORAGE_DRIVER);
    const up = await files.upload(systemContext(t.tenantId), { name: 'e.txt', mimeType: 'text/plain', data: Buffer.from('erase me') });
    const key = (await run(t, (tx) => row<{ storage_key: string }>(tx, sql`select storage_key from stored_file where id = ${up.id}`)))!.storage_key;
    expect(await storage.exists(key)).toBe(true);
    await files.remove(systemContext(t.tenantId), up.id);
    expect(await storage.exists(key)).toBe(false);
    const s = await run(t, (tx) => row<{ purge_now: boolean; purged_at: string | null }>(tx, sql`select purge_now, purged_at from stored_file where id = ${up.id}`));
    expect(s!.purge_now).toBe(true);
    expect(s!.purged_at).not.toBeNull();
  });

  it('legal hold blocks the sweep (record hold via origin, and via a live attachment) until released', async () => {
    const company = (await A.post('/records/company', { name: 'Held Files Co' })).body.data.id as string;
    const att = (await run(t, (tx) => row<{ id: string }>(tx, sql`insert into attachment (tenant_id, name, target_object, target_id) values (${t.tenantId}, 'a', 'x', ${company}) returning id`)))!.id;
    await run(t, (tx) => tx.execute(sql`update attachment set target_object = 'company' where id = ${att}`));
    const viaAttachment = await mkFile(t, { ageHours: 48, attachmentId: att });
    const viaOrigin = await mkFile(t, { ageHours: 48, origin: { object: 'company', id: company } });
    const hold = await A.post('/compliance/legal-holds', { name: 'H', scopeType: 'RECORD', targetObject: 'company', targetId: company });
    expect(hold.status).toBe(201);
    const r = await sweeper.sweepTenant(t.tenantId);
    expect(r).toMatchObject({ held: 2, deleted: 0 });
    expect(await disk.exists(viaAttachment.key)).toBe(true);
    expect(await disk.exists(viaOrigin.key)).toBe(true);
    expect((await state(t, viaOrigin.id))!.purge_error).toBe('legal_hold');
    // Explicit removal honours the hold as well.
    expect((await sweeper.purgeNow(t.tenantId, viaOrigin.id)).held).toBe(1);
    expect(await disk.exists(viaOrigin.key)).toBe(true);

    expect((await A.post(`/compliance/legal-holds/${hold.body.data.id}/release`, { reason: 'done' })).status).toBeLessThan(300);
    await retryNow(t, viaAttachment.id);
    await retryNow(t, viaOrigin.id);
    expect((await sweeper.sweepTenant(t.tenantId)).deleted).toBe(2);
    expect(await disk.exists(viaOrigin.key)).toBe(false);
  });

  it('keeps a blob that a live row still references, then deletes it with the last row', async () => {
    const key = `${t.tenantId}/shared/${randomUUID()}.txt`;
    await disk.put(key, Buffer.from('x'));
    const live = await mkFile(t, { ageHours: null, key, blob: false });
    const gone = await mkFile(t, { ageHours: 48, key, blob: false });
    const r = await sweeper.sweepTenant(t.tenantId);
    expect(r).toMatchObject({ kept: 1, deleted: 0 });
    expect(await disk.exists(key)).toBe(true);
    expect((await state(t, gone.id))!.purge_error).toBe('shared_key_kept');
    await run(t, (tx) => tx.execute(sql`update stored_file set deleted_at = now() - interval '48 hours' where id = ${live.id}`));
    expect((await sweeper.sweepTenant(t.tenantId)).deleted).toBe(1);
    expect(await disk.exists(key)).toBe(false);
  });

  it('a missing blob counts as success and a second run is a no-op', async () => {
    const f = await mkFile(t, { ageHours: 48, blob: false });
    expect(await sweeper.sweepTenant(t.tenantId)).toMatchObject({ deleted: 1, failed: 0 });
    expect((await state(t, f.id))!.purged_at).not.toBeNull();
    expect(await sweeper.sweepTenant(t.tenantId)).toMatchObject({ deleted: 0, kept: 0, held: 0, failed: 0 });
  });

  it('retries a failing delete with backoff without blocking the rest', async () => {
    const bad = await mkFile(t, { ageHours: 48 });
    const good = await mkFile(t, { ageHours: 49 });
    failKeys.add(bad.key);
    const r = await sweeper.sweepTenant(t.tenantId);
    expect(r).toMatchObject({ deleted: 1, failed: 1 });
    expect(await disk.exists(good.key)).toBe(false);
    const s = (await state(t, bad.id))!;
    expect(s.purged_at).toBeNull();
    expect(s.purge_attempts).toBe(1);
    expect(s.purge_error).toMatch(/unavailable/);
    expect(s.purge_next_at).not.toBeNull();
    // Still backing off: the next sweep leaves it alone.
    expect((await sweeper.sweepTenant(t.tenantId)).failed).toBe(0);
    failKeys.clear();
    await retryNow(t, bad.id);
    expect((await sweeper.sweepTenant(t.tenantId)).deleted).toBe(1);
    expect(await disk.exists(bad.key)).toBe(false);
    expect((await state(t, bad.id))!.purge_error).toBeNull();
  });

  it('sweeps every tenant under its own context and never crosses tenants', async () => {
    const a = await mkFile(t, { ageHours: 48 });
    const b = await mkFile(u, { ageHours: 48 });
    const b2 = await mkFile(u, { ageHours: 48 });
    expect((await sweeper.sweepTenant(t.tenantId)).deleted).toBe(1);
    expect(await disk.exists(a.key)).toBe(false);
    expect(await disk.exists(b.key)).toBe(true); // tenant U untouched by T's sweep
    expect((await state(u, b.id))!.purged_at).toBeNull();
    const all = await sweeper.sweepAll();
    expect(all.tenants).toBeGreaterThanOrEqual(2);
    expect(all.deleted).toBeGreaterThanOrEqual(2);
    expect(await disk.exists(b.key)).toBe(false);
    expect(await disk.exists(b2.key)).toBe(false);
    // Same storage key in two tenants: T's live row does not keep U's blob (keys are tenant-prefixed, but rows are tenant-scoped).
    const k = `shared-name/${randomUUID()}.txt`;
    await mkFile(t, { ageHours: null, key: k });
    const other = await mkFile(u, { ageHours: 48, key: k, blob: false });
    expect((await sweeper.sweepTenant(u.tenantId)).deleted).toBe(1);
    expect((await state(u, other.id))!.purged_at).not.toBeNull();
  });

  it('record destroy marks the file, and the sweep (not the destroy) removes the blob', async () => {
    const company = (await A.post('/records/company', { name: 'Destroy Files Co' })).body.data.id as string;
    const att = (await run(t, (tx) => row<{ id: string }>(tx, sql`insert into attachment (tenant_id, name, target_object, target_id) values (${t.tenantId}, 'a', 'company', ${company}) returning id`)))!.id;
    const f = await mkFile(t, { ageHours: null, attachmentId: att });
    expect((await A.delete(`/records/company/${company}?hard=true`)).status).toBe(204);
    const s = await run(t, (tx) => row<{ deleted_at: string | null; origin_object: string | null; origin_id: string | null }>(tx, sql`select deleted_at, origin_object, origin_id from stored_file where id = ${f.id}`));
    expect(s!.deleted_at).not.toBeNull();
    expect(s).toMatchObject({ origin_object: 'company', origin_id: company });
    expect(await disk.exists(f.key)).toBe(true); // blob untouched inside the destroy transaction
    await sweeper.sweepTenant(t.tenantId);
    expect(await disk.exists(f.key)).toBe(true); // still within the grace period
    await run(t, (tx) => tx.execute(sql`update stored_file set deleted_at = now() - interval '30 hours' where id = ${f.id}`));
    await sweeper.sweepTenant(t.tenantId);
    expect(await disk.exists(f.key)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------

describe('destroy cleans up the remaining record pointers', () => {
  const count = (tenant: TestTenant, text: Q) => run(tenant, async (tx) => Number((await row<{ n: string }>(tx, text))!.n));
  const oid = (tenant: TestTenant, apiName: string) => run(tenant, async (tx) => (await row<{ id: string }>(tx, sql`select id from object_metadata where api_name = ${apiName}`))!.id);

  async function seed(tenant: TestTenant, company: string) {
    const objectId = await oid(tenant, 'company');
    const tid = tenant.tenantId;
    return run(tenant, async (tx) => {
      const id = async (q: Q) => (await row<{ id: string }>(tx, q))!.id;
      await tx.execute(sql`insert into favourite (tenant_id, member_id, kind, object_id, record_id) values (${tid}, ${tenant.memberId}, 'RECORD', ${objectId}, ${company})`);
      await tx.execute(sql`insert into record_share (tenant_id, object_id, record_id, grantee_type, grantee_id, access) values (${tid}, ${objectId}, ${company}, 'member', ${tenant.memberId}, 'read')`);
      const model = await id(sql`insert into territory_model (tenant_id, name) values (${tid}, 'M') returning id`);
      const terr = await id(sql`insert into territory (tenant_id, name, model_id) values (${tid}, 'T', ${model}) returning id`);
      await tx.execute(sql`insert into territory_assignment (tenant_id, model_id, territory_id, object, record_id) values (${tid}, ${model}, ${terr}, 'company', ${company})`);
      const seg = await id(sql`insert into segment (tenant_id, name, object_type, member_count, contactable_count) values (${tid}, 'S', 'company', 1, 1) returning id`);
      await tx.execute(sql`insert into segment_member (tenant_id, segment_id, record_id) values (${tid}, ${seg}, ${company})`);
      await tx.execute(sql`insert into record_score (tenant_id, object, record_id, kind, score, grade) values (${tid}, 'company', ${company}, 'ACCOUNT', 50, 'B')`);
      const proc = await id(sql`insert into approval_process (tenant_id, object, name, steps) values (${tid}, 'company', 'P', '[]') returning id`);
      const state = (status: string) => JSON.stringify({ id: 'x', status, history: [{ at: 'then', userId: 'a', action: 'submitted' }] });
      const pending = await id(sql`insert into approval_request (tenant_id, process_id, object, record_id, submitter_id, status, state) values (${tid}, ${proc}, 'company', ${company}, ${randomUUID()}, 'PENDING', ${state('PENDING')}::jsonb) returning id`);
      const decided = await id(sql`insert into approval_request (tenant_id, process_id, object, record_id, submitter_id, status, state) values (${tid}, ${proc}, 'company', ${company}, ${randomUUID()}, 'APPROVED', ${state('APPROVED')}::jsonb) returning id`);
      const wf = await id(sql`insert into workflow (tenant_id, name) values (${tid}, 'W') returning id`);
      const ver = await id(sql`insert into workflow_version (tenant_id, workflow_id, version, status, trigger, definition_hash) values (${tid}, ${wf}, 1, 'ACTIVE', '{}'::jsonb, 'h') returning id`);
      const waiting = await id(sql`insert into workflow_run (tenant_id, workflow_id, version_id, status, trigger_type, record_id) values (${tid}, ${wf}, ${ver}, 'WAITING', 'manual', ${company}) returning id`);
      const done = await id(sql`insert into workflow_run (tenant_id, workflow_id, version_id, status, trigger_type, record_id) values (${tid}, ${wf}, ${ver}, 'COMPLETED', 'manual', ${company}) returning id`);
      const tr = await id(sql`insert into transition_def (tenant_id, object, field, to_option) values (${tid}, 'company', 'stage', ${'won' + randomUUID().slice(0, 8)}) returning id`);
      await tx.execute(sql`insert into transition_checklist_state (tenant_id, transition_id, record_id, item_id) values (${tid}, ${tr}, ${company}, 'i1')`);
      // compliance / audit rows that must survive
      await tx.execute(sql`insert into retention_log (tenant_id, policy_id, object, record_id, action) values (${tid}, ${randomUUID()}, 'company', ${company}, 'ANONYMISE')`);
      return { seg, pending, decided, waiting, done };
    });
  }

  const pointers = (tenant: TestTenant, company: string) => Promise.all([
    count(tenant, sql`select count(*)::text n from favourite where record_id = ${company}`),
    count(tenant, sql`select count(*)::text n from record_share where record_id = ${company}`),
    count(tenant, sql`select count(*)::text n from territory_assignment where record_id = ${company}`),
    count(tenant, sql`select count(*)::text n from segment_member where record_id = ${company}`),
    count(tenant, sql`select count(*)::text n from record_score where record_id = ${company}`),
    count(tenant, sql`select count(*)::text n from transition_checklist_state where record_id = ${company}`),
  ]);

  it('deletes pointers, cancels pending approvals, stops waiting runs, keeps history and compliance rows', async () => {
    const company = (await A.post('/records/company', { name: 'Pointer Co' })).body.data.id as string;
    const other = (await A.post('/records/company', { name: 'Other Co' })).body.data.id as string;
    const s = await seed(t, company);
    await seed(t, other);
    expect(await pointers(t, company)).toEqual([1, 1, 1, 1, 1, 1]);

    // The trash purge has no user hook, so the pending approval does not lock the record out.
    await run(t, (tx) => tx.execute(sql`update company set deleted_at = now() - interval '40 days' where id = ${company}`));
    await app.get(MaintenanceService).purgeTrash({ tenantId: t.tenantId });
    expect(await count(t, sql`select count(*)::text n from company where id = ${company}`)).toBe(0);

    expect(await pointers(t, company)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(await pointers(t, other)).toEqual([1, 1, 1, 1, 1, 1]);
    // segment history and counters
    expect(await count(t, sql`select member_count::text n from segment where id = ${s.seg}`)).toBe(0);
    expect(await count(t, sql`select count(*)::text n from segment_membership_event where segment_id = ${s.seg} and record_id = ${company} and kind = 'leave' and reason = 'record_destroyed'`)).toBe(1);

    const pending = await run(t, (tx) => row<{ status: string; state: { status: string; history: { action: string; comment?: string }[] } }>(tx, sql`select status, state from approval_request where id = ${s.pending}`));
    expect(pending!.status).toBe('CANCELLED');
    expect(pending!.state.status).toBe('CANCELLED');
    expect(pending!.state.history.at(-1)).toMatchObject({ action: 'cancelled', comment: expect.stringMatching(/permanently deleted/) });
    expect(pending!.state.history).toHaveLength(2);
    const decided = await run(t, (tx) => row<{ status: string; record_id: string }>(tx, sql`select status, record_id from approval_request where id = ${s.decided}`));
    expect(decided).toEqual({ status: 'APPROVED', record_id: company });
    expect(await count(t, sql`select count(*)::text n from approval_request where record_id = ${other} and status = 'PENDING'`)).toBe(1);

    const runs = await run(t, (tx) => tx.execute(sql`select id, status from workflow_run where record_id = ${company}`));
    const byId = Object.fromEntries(runs.rows.map((r) => [(r as { id: string }).id, (r as { status: string }).status]));
    expect(byId[s.waiting]).toBe('STOPPED');
    expect(byId[s.done]).toBe('COMPLETED');

    expect(await count(t, sql`select count(*)::text n from retention_log where record_id = ${company}`)).toBe(1);
  });

  it('API hard delete also cleans pointers; another tenant with the same ids is untouched', async () => {
    const company = (await A.post('/records/company', { name: 'Api Pointer Co' })).body.data.id as string;
    const seeded = await seed(t, company);
    // A pending approval locks the record for users; this test is about the API path, so decide it first.
    await run(t, (tx) => tx.execute(sql`update approval_request set status = 'APPROVED' where id = ${seeded.pending}`));
    // Tenant U has its own company object metadata and rows pointing at the same uuid.
    const uObj = await oid(u, 'company');
    await run(u, async (tx) => {
      await tx.execute(sql`insert into favourite (tenant_id, member_id, kind, object_id, record_id) values (${u.tenantId}, ${u.memberId}, 'RECORD', ${uObj}, ${company})`);
      await tx.execute(sql`insert into record_score (tenant_id, object, record_id, kind, score, grade) values (${u.tenantId}, 'company', ${company}, 'ACCOUNT', 10, 'C')`);
    });
    expect((await A.delete(`/records/company/${company}?hard=true`)).status).toBe(204);
    expect(await pointers(t, company)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(await count(u, sql`select count(*)::text n from favourite where record_id = ${company}`)).toBe(1);
    expect(await count(u, sql`select count(*)::text n from record_score where record_id = ${company}`)).toBe(1);
  });

  it('a held record cannot be destroyed, so its pointers and the hold rows stay', async () => {
    const company = (await A.post('/records/company', { name: 'Held Pointer Co' })).body.data.id as string;
    await seed(t, company);
    const hold = await A.post('/compliance/legal-holds', { name: 'H2', scopeType: 'RECORD', targetObject: 'company', targetId: company });
    expect(hold.status).toBe(201);
    expect((await A.delete(`/records/company/${company}?hard=true`)).status).toBe(422);
    expect(await pointers(t, company)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(await count(t, sql`select count(*)::text n from legal_hold where target_id = ${company} and status = 'ACTIVE'`)).toBe(1);
  });
});

describe('merge re-points the same pointers', () => {
  const count = (tenant: TestTenant, text: Q) => run(tenant, async (tx) => Number((await row<{ n: string }>(tx, text))!.n));

  it('moves favourites, shares, territories and segment membership; conflicts keep one row', async () => {
    const mk = async (name: string) => (await A.post('/records/company', { name })).body.data.id as string;
    const survivor = await mk('Survivor Co');
    const loser = await mk('Loser Co');
    const objectId = (await run(t, (tx) => row<{ id: string }>(tx, sql`select id from object_metadata where api_name = 'company'`)))!.id;
    const tid = t.tenantId;
    const ids = await run(t, async (tx) => {
      const id = async (q: Q) => (await row<{ id: string }>(tx, q))!.id;
      const model = await id(sql`insert into territory_model (tenant_id, name) values (${tid}, 'MM') returning id`);
      const t1 = await id(sql`insert into territory (tenant_id, name, model_id) values (${tid}, 'T1', ${model}) returning id`);
      const t2 = await id(sql`insert into territory (tenant_id, name, model_id) values (${tid}, 'T2', ${model}) returning id`);
      const seg1 = await id(sql`insert into segment (tenant_id, name, object_type) values (${tid}, 'S1', 'company') returning id`);
      const seg2 = await id(sql`insert into segment (tenant_id, name, object_type) values (${tid}, 'S2', 'company') returning id`);
      for (const rec of [survivor, loser]) {
        await tx.execute(sql`insert into favourite (tenant_id, member_id, kind, object_id, record_id) values (${tid}, ${t.memberId}, 'RECORD', ${objectId}, ${rec})`);
        await tx.execute(sql`insert into record_share (tenant_id, object_id, record_id, grantee_type, grantee_id, access) values (${tid}, ${objectId}, ${rec}, 'member', ${t.memberId}, 'read')`);
        await tx.execute(sql`insert into territory_assignment (tenant_id, model_id, territory_id, object, record_id) values (${tid}, ${model}, ${t1}, 'company', ${rec})`);
        await tx.execute(sql`insert into segment_member (tenant_id, segment_id, record_id) values (${tid}, ${seg1}, ${rec})`);
      }
      // Only the loser: these must move.
      await tx.execute(sql`insert into favourite (tenant_id, member_id, kind, object_id, record_id) values (${tid}, ${u.memberId}, 'RECORD', ${objectId}, ${loser})`).catch(() => undefined);
      await tx.execute(sql`insert into territory_assignment (tenant_id, model_id, territory_id, object, record_id) values (${tid}, ${model}, ${t2}, 'company', ${loser})`);
      await tx.execute(sql`insert into segment_member (tenant_id, segment_id, record_id) values (${tid}, ${seg2}, ${loser})`);
      await tx.execute(sql`insert into record_share (tenant_id, object_id, record_id, grantee_type, grantee_id, access) values (${tid}, ${objectId}, ${loser}, 'role', ${randomUUID()}, 'edit')`);
      return { seg2 };
    });

    const res = await A.post('/records/company/merge', { survivorId: survivor, mergeIds: [loser] });
    expect(res.status).toBeLessThan(300);

    const on = (table: string, rec: string) => count(t, sql`select count(*)::text n from ${sql.identifier(table)} where record_id = ${rec}`);
    for (const table of ['favourite', 'record_share', 'territory_assignment', 'segment_member']) expect(await on(table, loser)).toBe(0);
    // Conflicts collapse (one favourite for the member, one share for the member, one territory T1, one segment S1) and the loser-only rows arrive.
    expect(await count(t, sql`select count(*)::text n from favourite where record_id = ${survivor} and member_id = ${t.memberId}`)).toBe(1);
    expect(await count(t, sql`select count(*)::text n from record_share where record_id = ${survivor} and grantee_type = 'member'`)).toBe(1);
    expect(await count(t, sql`select count(*)::text n from record_share where record_id = ${survivor} and grantee_type = 'role' and access = 'edit'`)).toBe(1);
    expect(await on('territory_assignment', survivor)).toBe(2);
    expect(await on('segment_member', survivor)).toBe(2);
    expect(await count(t, sql`select count(*)::text n from segment_member where segment_id = ${ids.seg2} and record_id = ${survivor}`)).toBe(1);
  });
});
