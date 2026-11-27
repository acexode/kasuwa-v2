import type { AddressInfo } from 'node:net';
import { Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { DbService, rows } from '../src/core/db/db.service';
import { ProblemFilter } from '../src/core/http/problem.filter';
import { EventRegistry } from '../src/core/events/event-registry';
import { OutboxDispatcher } from '../src/core/events/dispatcher.service';
import type { KasuwaEvent } from '../src/core/events/events.types';
import { OnKasuwaEvent, typeMatches } from '../src/core/events/on-event.decorator';
import { WorkersService } from '../src/core/events/workers.service';
import { MaintenanceService } from '../src/core/maintenance/maintenance.service';
import { runWithContextHolder, systemContext } from '../src/core/request-context/request-context';
import { addMember, api, drainEvents, signup, type TestTenant } from './helpers/app';

const seen: KasuwaEvent[] = [];

@Injectable()
class SpyHandler {
  @OnKasuwaEvent('record.created', { object: 'company' })
  onCompany(e: KasuwaEvent) {
    seen.push(e);
  }
  @OnKasuwaEvent('record.*')
  onAny(e: KasuwaEvent) {
    seen.push({ ...e, type: `any:${e.type}` });
  }
}

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;

beforeAll(async () => {
  const mod = await Test.createTestingModule({ imports: [AppModule], providers: [SpyHandler] }).compile();
  app = mod.createNestApplication<NestExpressApplication>({ logger: false });
  app.setGlobalPrefix('api/v1');
  app.use(cookieParser());
  app.use((_req: unknown, _res: unknown, next: () => void) => runWithContextHolder(next));
  app.useGlobalFilters(new ProblemFilter());
  await app.init();
  t = await signup(app);
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

describe('events', () => {
  it('matches type patterns', () => {
    expect(typeMatches('record.*', 'record.created')).toBe(true);
    expect(typeMatches('record.created', 'record.updated')).toBe(false);
    expect(typeMatches('*', 'x.y')).toBe(true);
  });

  it('writes outbox rows in the same transaction as the data change', async () => {
    const before = await app.get(DbService).withTenantTx(systemContext(t.tenantId), (tx) => rows(tx, sql`select 1 from outbox_event where type = 'record.created'`));
    const bad = await A.post('/records/company', { name: 'x', employees: 'nope' });
    expect(bad.status).toBe(400);
    const after = await app.get(DbService).withTenantTx(systemContext(t.tenantId), (tx) => rows(tx, sql`select 1 from outbox_event where type = 'record.created'`));
    expect(after.length).toBe(before.length);
  });

  it('routes events to @OnKasuwaEvent handlers with object filters; update payload has before/after/changedFields', async () => {
    seen.length = 0;
    const c = await A.post('/records/company', { name: 'Evented' });
    await A.post('/records/person', { name: { firstName: 'P', lastName: 'Q' } });
    await A.patch(`/records/company/${c.body.data.id}`, { name: 'Evented 2', employees: 3 });
    await drainEvents(app);
    const mine = seen.filter((e) => e.tenantId === t.tenantId);
    expect(mine.filter((e) => e.type === 'record.created')).toHaveLength(1); // company only
    expect(mine.filter((e) => e.type === 'any:record.created')).toHaveLength(2);
    const upd = mine.find((e) => e.type === 'any:record.updated')!;
    expect(upd.payload.changedFields).toEqual(expect.arrayContaining(['name', 'employees']));
    expect((upd.payload.before as { name: string }).name).toBe('Evented');
    expect((upd.payload.after as { name: string }).name).toBe('Evented 2');
    expect(upd.actor.type).toBe('user');
    const pending = await app.get(DbService).ownerDb.execute(sql`select count(*)::int as n from outbox_event where tenant_id = ${t.tenantId} and dispatched_at is null`);
    expect((pending.rows[0] as { n: number }).n).toBe(0);
  });

  it('a failing handler does not block the others and is reported', async () => {
    const reg = app.get(EventRegistry);
    const ok: string[] = [];
    const handlers = (reg as unknown as { handlers: { name: string; invoke: (e: KasuwaEvent) => unknown; sub: { types: string[]; filter: object } }[] }).handlers;
    handlers.push({ name: 'boom', invoke: () => { throw new Error('boom'); }, sub: { types: ['test.fail'], filter: {} } });
    handlers.push({ name: 'fine', invoke: () => { ok.push('ran'); }, sub: { types: ['test.fail'], filter: {} } });
    await expect(reg.dispatch({ id: 'e', tenantId: t.tenantId, type: 'test.fail', object: null, recordId: null, payload: {}, actor: { type: 'system', id: 'x' }, createdAt: new Date().toISOString() })).rejects.toThrow(/1 event handler/);
    expect(ok).toEqual(['ran']);
    handlers.splice(-2);
  });
});

describe('timeline', () => {
  it('records created, updated (with diff), deleted and restored activities', async () => {
    const c = await A.post('/records/company', { name: 'Timeline Co' });
    const id = c.body.data.id;
    await A.patch(`/records/company/${id}`, { name: 'Timeline Co 2', employees: 7 });
    await A.delete(`/records/company/${id}`);
    await A.post(`/records/company/${id}/restore`);
    await drainEvents(app);
    const tl = await A.post('/records/timelineActivity/query', { filter: { targetId: { eq: id } }, sort: 'happenedAt:asc' });
    expect(tl.status, JSON.stringify(tl.body)).toBe(200);
    const names = tl.body.data.map((r: { name: string }) => r.name);
    expect(names).toEqual(['company.created', 'company.updated', 'company.deleted', 'company.restored']);
    const upd = tl.body.data[1];
    expect(upd.properties.diff.name).toEqual({ before: 'Timeline Co', after: 'Timeline Co 2' });
    expect(upd.properties.diff.updatedAt).toBeUndefined();
    expect(tl.body.data[0].createdBy.source).toBe('MANUAL');
  });

  it('shows notes and tasks linked to a record on its timeline; replays are idempotent', async () => {
    const p = await A.post('/records/person', { name: { firstName: 'Linked', lastName: 'Person' } });
    const note = await A.post('/records/note', { title: 'Call notes' });
    await A.post('/records/noteTarget', { noteId: note.body.data.id, targetObject: 'person', targetId: p.body.data.id });
    const task = await A.post('/records/task', { title: 'Follow up' });
    await A.post('/records/taskTarget', { taskId: task.body.data.id, targetObject: 'person', targetId: p.body.data.id });
    await drainEvents(app);
    const tl = await A.post('/records/timelineActivity/query', { filter: { targetId: { eq: p.body.data.id } } });
    const byName = Object.fromEntries(tl.body.data.map((r: { name: string }) => [r.name, r]));
    expect(byName['linked-note.created'].linkedCachedName).toBe('Call notes');
    expect(byName['linked-task.created'].linkedCachedName).toBe('Follow up');
    // replaying the same events must not duplicate rows
    await app.get(DbService).ownerDb.execute(sql`update outbox_event set dispatched_at = null where tenant_id = ${t.tenantId}`);
    await drainEvents(app);
    const again = await A.post('/records/timelineActivity/query', { filter: { targetId: { eq: p.body.data.id } } });
    expect(again.body.totalCount).toBe(tl.body.totalCount);
  });

  it('timeline rows inherit the programme of their record', async () => {
    const tl = await A.post('/records/timelineActivity/query', { filter: { targetObject: { eq: 'company' } }, limit: 1 });
    expect(tl.body.data[0].programmeId).toBe(t.programmeId);
  });
});

describe('trash cleanup', () => {
  it('purges records past the tenant retention window and emits record.destroyed', async () => {
    const old = await A.post('/records/company', { name: 'Old trash' });
    const fresh = await A.post('/records/company', { name: 'Fresh trash' });
    await A.delete(`/records/company/${old.body.data.id}`);
    await A.delete(`/records/company/${fresh.body.data.id}`);
    const dbs = app.get(DbService);
    await dbs.withTenantTx(systemContext(t.tenantId), (tx) => tx.execute(sql`update company set deleted_at = now() - interval '15 days' where id = ${old.body.data.id}`));
    const purged = await app.get(MaintenanceService).purgeTrash({ tenantId: t.tenantId });
    expect(purged).toBe(1);
    expect((await A.get(`/records/company/${old.body.data.id}?withDeleted=true`)).status).toBe(404);
    expect((await A.get(`/records/company/${fresh.body.data.id}?withDeleted=true`)).status).toBe(200);
    const ev = await dbs.withTenantTx(systemContext(t.tenantId), (tx) => rows(tx, sql`select 1 from outbox_event where type = 'record.destroyed' and record_id = ${old.body.data.id}`));
    expect(ev).toHaveLength(1);
    // retention is configurable per tenant
    await dbs.ownerDb.execute(sql`update tenant set settings = jsonb_set(settings, '{trashRetentionDays}', '30') where id = ${t.tenantId}`);
    await dbs.withTenantTx(systemContext(t.tenantId), (tx) => tx.execute(sql`update company set deleted_at = now() - interval '20 days' where id = ${fresh.body.data.id}`));
    expect(await app.get(MaintenanceService).purgeTrash({ tenantId: t.tenantId })).toBe(0);
  });
});

describe('workers and realtime', () => {
  it('BullMQ pipeline delivers events to handlers and SSE clients, filtered by permission', async () => {
    const workers = app.get(WorkersService);
    await app.listen(0);
    const port = (app.getHttpServer().address() as AddressInfo).port;
    const member = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    // member may not read opportunities
    await app.get(DbService).withTenantTx(systemContext(t.tenantId), (tx) =>
      tx.execute(sql`insert into object_permission (tenant_id, role_id, object_id, can_read)
        select ${t.tenantId}, r.id, o.id, false from role r, object_metadata o where r.label = 'Member' and o.api_name = 'opportunity'`),
    );

    const open = async (token: string) => {
      const ctrl = new AbortController();
      const res = await fetch(`http://localhost:${port}/api/v1/events/stream?access_token=${token}&tenant=${t.slug}`, { signal: ctrl.signal });
      expect(res.status).toBe(200);
      const chunks: string[] = [];
      void (async () => {
        const reader = res.body!.getReader();
        const dec = new TextDecoder();
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) return;
            chunks.push(dec.decode(value));
          }
        } catch { /* aborted */ }
      })();
      return { chunks, close: () => ctrl.abort() };
    };
    const admin = await open(t.token);
    const restricted = await open(member.token);
    await new Promise((r) => setTimeout(r, 300));

    seen.length = 0;
    await workers.start({ pollMs: 100 });
    try {
      await A.post('/records/company', { name: 'Live company' });
      await A.post('/records/opportunity', { name: 'Live opp' });
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline && !(admin.chunks.join('').includes('Live opp') && seen.some((e) => e.type === 'record.created'))) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 500));
      const adminText = admin.chunks.join('');
      const restrictedText = restricted.chunks.join('');
      expect(adminText).toContain('event: record.created');
      expect(adminText).toContain('Live company');
      expect(adminText).toContain('Live opp');
      expect(restrictedText).toContain('Live company');
      expect(restrictedText).not.toContain('Live opp');
      expect(seen.some((e) => e.type === 'record.created')).toBe(true);
    } finally {
      admin.close();
      restricted.close();
      await workers.stop();
      await app.get(OutboxDispatcher).closeQueue();
    }
  }, 40000);

  it('SSE requires authentication', async () => {
    const port = (app.getHttpServer().address() as AddressInfo).port;
    const res = await fetch(`http://localhost:${port}/api/v1/events/stream?tenant=${t.slug}`);
    expect(res.status).toBe(401);
  });
});
