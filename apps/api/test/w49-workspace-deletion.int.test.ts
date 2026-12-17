import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addMember, api, PASSWORD, signup, startApp } from './helpers/app';
import { DbService, row } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { STORAGE_DRIVER, type StorageDriver } from '../src/modules/files/storage';
import { TransactionalMail } from '../src/modules/messaging/transactional/transactional';
import { ModuleSchedules } from '../src/modules/wiring/schedules';
import { WorkspaceLifecycleService } from '../src/modules/wiring/workspace-lifecycle.service';

let app: NestExpressApplication;
let db: DbService;
let life: WorkspaceLifecycleService;
const sent: { stage: string; to: string }[] = [];

beforeAll(async () => {
  app = await startApp();
  db = app.get(DbService);
  life = app.get(WorkspaceLifecycleService);
  vi.spyOn(app.get(TransactionalMail), 'send').mockImplementation(async (kind, to, _l, props) => {
    if (kind === 'workspaceDeletion') sent.push({ stage: (props as { stage: string }).stage, to });
    return {} as never;
  });
});
afterAll(async () => { await app.close(); });

const shiftPurge = (tenantId: string, interval: string) => db.ownerDb.execute(sql`update tenant set purge_after = now() + ${interval}::interval where id = ${tenantId}`);
const status = (tenantId: string) => row<{ status: string; purge_after: string | null; n: number }>(db.ownerDb, sql`select status, purge_after, (select count(*)::int from tenant_member where tenant_id = ${tenantId}) as n from tenant where id = ${tenantId}`);

describe('deleting a workspace', () => {
  it('starts a grace period, tells the members, can be restored by the owner only', async () => {
    const t = await signup(app, 'W49 Grace');
    const second = await addMember(app, t, { role: 'Admin' });
    const owner = api(app, t.token, t.slug);
    expect((await owner.post('/workspace/delete', { confirm: t.slug })).status).toBe(204);

    const s = await status(t.tenantId);
    expect(s?.status).toBe('deleted');
    expect(s?.purge_after && new Date(s.purge_after).getTime() > Date.now() + 29 * 86_400_000).toBe(true);

    // /auth/me carries the date so the web app can show it.
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${t.token}`);
    const m = me.body.data.memberships.find((x: { tenant: { slug: string } }) => x.tenant.slug === t.slug);
    expect(m.tenant.status).toBe('deleted');
    expect(m.tenant.purgeAfter).toBeTruthy();

    sent.length = 0;
    const mine = (stage: string) => sent.filter((x) => x.stage === stage && [t.email, second.email].includes(x.to)).map((x) => x.to).sort();
    await life.run();
    expect(mine('deleted')).toEqual([t.email, second.email].sort()); // both members
    await life.run();
    expect(mine('deleted')).toHaveLength(2); // never twice

    const post = (token: string) => request(app.getHttpServer()).post(`/api/v1/tenants/${t.slug}/restore`).set('Authorization', `Bearer ${token}`);
    expect((await post(second.token)).status).toBe(404); // not the owner
    expect((await post(t.token)).status).toBe(204);
    expect((await status(t.tenantId))?.status).toBe('active');
    expect((await owner.get('/workspace')).status).toBe(200);
    expect((await post(t.token)).status).toBe(400); // already active
  });

  it('reminds the owner a week out, then purges: data gone, files removed, address free', async () => {
    const t = await signup(app, 'W49 Purge');
    const other = await addMember(app, t, { role: 'Admin' });
    const owner = api(app, t.token, t.slug);
    const storage = app.get<StorageDriver>(STORAGE_DRIVER);
    await storage.put(`${t.tenantId}/w49.txt`, Buffer.from('x'), 'text/plain');
    await db.withTenantTx(systemContext(t.tenantId), (tx) => tx.execute(sql`insert into stored_file (tenant_id, storage_key, name, mime_type, size) values (${t.tenantId}, ${`${t.tenantId}/w49.txt`}, 'w49.txt', 'text/plain', 1)`));
    expect((await owner.post('/workspace/delete', { confirm: t.slug })).status).toBe(204);

    sent.length = 0;
    await shiftPurge(t.tenantId, '6 days');
    await life.run();
    const mine = (stage: string) => sent.filter((x) => x.stage === stage && [t.email, other.email].includes(x.to)).map((x) => x.to);
    expect(mine('reminder')).toEqual([t.email]); // owner only
    await life.run();
    expect(mine('reminder')).toHaveLength(1);

    await shiftPurge(t.tenantId, '-1 minute');
    await app.get(ModuleSchedules).run('workspace-lifecycle'); // the entry point the worker calls every 5 minutes
    expect(await status(t.tenantId)).toBeUndefined();
    expect(await storage.exists(`${t.tenantId}/w49.txt`)).toBe(false);
    expect(mine('purged')).toEqual([t.email]);

    // The address can be used again, and the old workspace cannot be brought back.
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: t.email, password: PASSWORD });
    const token = login.body.data?.accessToken ?? login.body.accessToken;
    const again = await request(app.getHttpServer()).post('/api/v1/tenants').set('Authorization', `Bearer ${token}`).send({ name: 'W49 Purge', slug: t.slug });
    expect(again.status).toBeLessThan(300);
    expect((await request(app.getHttpServer()).post(`/api/v1/tenants/${t.slug}/restore`).set('Authorization', `Bearer ${token}`)).status).toBe(400); // the address now holds a live workspace
  });

  it('does not purge a workspace whose grace period is still running', async () => {
    const t = await signup(app, 'W49 Waiting');
    expect((await api(app, t.token, t.slug).post('/workspace/delete', { confirm: t.slug })).status).toBe(204);
    await life.run();
    expect((await status(t.tenantId))?.status).toBe('deleted');
  });
});
