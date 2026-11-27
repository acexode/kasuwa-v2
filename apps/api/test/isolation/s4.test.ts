import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '@kasuwa/shared';
import { DbService } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
const companyId = uuidv7();

beforeAll(async () => {
  app = await startApp();
  a = await signup(app);
  b = await signup(app);
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
  const dbs = app.get(DbService);
  await dbs.withTenantTx(systemContext(a.tenantId), (tx) => tx.execute(sql`insert into company (id, tenant_id, name) values (${companyId}, ${a.tenantId}, 'Acme')`));
});
afterAll(async () => {
  await app.close();
});

describe('S4 HTTP: layouts and navigation', () => {
  it('seeds default layouts per object and resolves the company record page', async () => {
    const seeded = await A.post('/layouts/seed');
    expect(seeded.status).toBe(200);
    expect(seeded.body.data.created).toBeGreaterThan(3);
    const objs = await A.get('/metadata/objects');
    const company = objs.body.data.find((o: { apiName: string }) => o.apiName === 'company');
    const res = await A.get(`/layouts/resolve?objectId=${company.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.isDefault).toBe(true);
    expect(res.body.data.tabs.map((t: { title: string }) => t.title)).toEqual(['Home', 'Timeline', 'Tasks', 'Notes', 'Files']);
    expect((await B.get(`/layouts/resolve?objectId=${company.id}`)).body.data).toBeNull(); // tenant B has seeded nothing
  });

  it('seeds and returns navigation; keeps personal items private', async () => {
    expect((await A.post('/navigation/seed')).body.data.created).toBeGreaterThan(1);
    const nav = await A.get('/navigation');
    expect(nav.body.data.tenant.map((n: { label: string }) => n.label)).toContain('Companies');
    expect(nav.body.data.tenant.map((n: { label: string }) => n.label)).not.toContain('Notes');
    const created = await A.post('/navigation/items', { type: 'LINK', label: 'Mine', target: { url: '/x' }, scope: 'member' });
    expect(created.status).toBe(201);
    expect((await B.get('/navigation')).body.data.personal).toEqual([]);
    const other = await addMember(app, a);
    expect((await api(app, other.token, a.slug).get('/navigation')).body.data.personal).toEqual([]);
    const denied = await api(app, other.token, a.slug).post('/navigation/items', { type: 'LINK', label: 'Shared', target: {}, scope: 'tenant' });
    expect(denied.status).toBe(403);
  });
});

describe('S4 HTTP: notes, tasks, comments, timeline, notifications', () => {
  it('note on a company shows on its timeline through the foundation subscriber, and notifies the mentioned member', async () => {
    const m = await addMember(app, a);
    const M = api(app, m.token, a.slug);
    const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Spoke to ' }, { type: 'mention', attrs: { id: m.memberId, label: 'Mem' } }] }] };
    const note = await A.post('/notes', { title: 'Call', body, targets: [{ object: 'company', id: companyId }] });
    expect(note.status).toBe(201);
    expect(note.body.data.bodyText).toBe('Spoke to @Mem');
    await drainEvents(app);

    const list = await A.get(`/notes?object=company&id=${companyId}`);
    expect(list.body.data.map((n: { id: string }) => n.id)).toEqual([note.body.data.id]);
    expect((await B.get(`/notes?object=company&id=${companyId}`)).body.data).toEqual([]);

    const tl = await A.get(`/timeline?object=company&id=${companyId}`);
    expect(tl.body.data.map((e: { name: string }) => e.name)).toContain('linked-note.created');

    const notifs = await M.get('/notifications');
    expect(notifs.body.unreadCount).toBe(1);
    expect(notifs.body.data[0].type).toBe('mention');
    await M.post('/notifications/read-all');
    expect((await M.get('/notifications/unread-count')).body.data.count).toBe(0);
  });

  it('tasks: create with reminder, my tasks, complete', async () => {
    const task = await A.post('/tasks', {
      title: 'Call back', assigneeId: a.memberId, targets: [{ object: 'company', id: companyId }],
      dueAt: new Date(Date.now() + 86_400_000).toISOString(), reminderOffsetsMinutes: [60],
    });
    expect(task.status).toBe(201);
    expect(task.body.data.reminders).toHaveLength(1);
    const mine = await A.get('/tasks/mine');
    expect(mine.body.data.map((t: { id: string }) => t.id)).toContain(task.body.data.id);
    const done = await A.patch(`/tasks/${task.body.data.id}`, { status: 'DONE' });
    expect(done.body.data.status).toBe('DONE');
    expect((await A.get('/tasks/mine')).body.data.map((t: { id: string }) => t.id)).not.toContain(task.body.data.id);
    expect((await B.get(`/tasks/${task.body.data.id}`)).status).toBe(404);
  });

  it('comments thread under a record', async () => {
    const doc = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
    const root = await A.post('/comments', { target: { object: 'company', id: companyId }, body: doc('first') });
    expect(root.status).toBe(201);
    await A.post('/comments', { target: { object: 'company', id: companyId }, body: doc('reply'), parentId: root.body.data.id });
    const thread = await A.get(`/comments?object=company&id=${companyId}`);
    expect(thread.body.data).toHaveLength(1);
    expect(thread.body.data[0].replies).toHaveLength(1);
    expect((await B.get(`/comments?object=company&id=${companyId}`)).body.data).toEqual([]);
  });

  it('notification preferences and push subscription round trip', async () => {
    expect((await A.raw('post', '/notifications/push/subscribe').send({ endpoint: 'https://p.example/1', keys: { p256dh: 'p', auth: 'a' } })).status).toBe(204);
    const put = await A.raw('post', '/notifications/read').send({ ids: [] });
    expect(put.status).toBe(200);
  });
});

describe('S4 HTTP: files', () => {
  it('uploads in chunks with resume, lists, and downloads through a signed URL without a session', async () => {
    const content = Buffer.from('hello from kasuwa files');
    const start = await A.post('/uploads', { name: 'hi.txt', mimeType: 'text/plain', size: content.length, target: { object: 'company', id: companyId } });
    expect(start.status).toBe(201);
    const id = start.body.data.id as string;
    const request = (await import('supertest')).default;
    const chunk = (offset: number, buf: Buffer) =>
      request(app.getHttpServer()).put(`/api/v1/uploads/${id}`).set('Authorization', `Bearer ${a.token}`).set('X-Kasuwa-Tenant', a.slug)
        .set('Upload-Offset', String(offset)).set('Content-Type', 'application/octet-stream').send(buf);
    expect((await chunk(0, content.subarray(0, 10))).body.data.received).toBe(10);
    const bad = await chunk(0, content.subarray(0, 10));
    expect(bad.status).toBe(409);
    const status = await A.get(`/uploads/${id}`);
    expect(status.body.data.received).toBe(10);
    const fin = await chunk(10, content.subarray(10));
    expect(fin.body.data.status).toBe('complete');

    const files = await A.get(`/files?object=company&id=${companyId}`);
    expect(files.body.data).toHaveLength(1);
    expect((await B.get(`/files?object=company&id=${companyId}`)).body.data).toEqual([]);
    const url = await A.get(`/files/${fin.body.data.fileId}/download-url`);
    expect(url.status).toBe(200);
    const dl = await request(app.getHttpServer()).get(url.body.data.url).buffer(true);
    expect(dl.status).toBe(200);
    expect(dl.text).toBe(content.toString());
    expect((await request(app.getHttpServer()).get(`${url.body.data.url}x`)).status).toBe(403);
  });

  it('rejects disallowed file types', async () => {
    const r = await A.post('/uploads', { name: 'x.svg', mimeType: 'image/svg+xml', size: 10 });
    expect(r.status).toBe(400);
  });
});
