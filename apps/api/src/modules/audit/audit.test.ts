import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type Redis from 'ioredis';
import { sql } from 'drizzle-orm';
import { DbService } from '../../core/db/db.service';
import { makeDb, makeRedis, makeTenant, TestTenant } from '../../../test/s7/helpers';
import { AuditConsumer } from './audit.consumer';
import { AuditService } from './audit.service';

let dbs: DbService;
let redis: Redis;
let audit: AuditService;
let t: TestTenant;

beforeAll(async () => {
  dbs = makeDb();
  redis = makeRedis();
  audit = new AuditService(dbs, redis);
  t = await makeTenant(dbs, 'audit');
});
afterAll(async () => {
  redis.disconnect();
  await dbs.onApplicationShutdown();
});

const actor = { type: 'user', id: '33333333-3333-4333-8333-333333333333' };

describe('audit chain', () => {
  it('chains rows and verifies, including under concurrency', async () => {
    await Promise.all(Array.from({ length: 8 }, (_, i) => audit.append(t.tenantId, { type: 'record.created', actor, object: 'person', payload: { i } })));
    const v = await audit.verify(t.tenantId);
    expect(v).toMatchObject({ ok: true, checked: 8, fromGenesis: true });
    const { data } = await audit.query(t.tenantId, { limit: 3 });
    expect(data.map((r) => r.seq)).toEqual([8, 7, 6]);
    expect(data[0]?.prevHash).toBe((await audit.query(t.tenantId, { limit: 2 })).data[1]?.hash);
  });

  it('refuses updates and deletes through the app role', async () => {
    const msg = async (q: ReturnType<typeof sql>) => {
      try {
        await dbs.withTenantTx(t.ctx, (tx) => tx.execute(q));
      } catch (e) {
        return String((e as Error).cause ?? e);
      }
      return 'no error';
    };
    expect(await msg(sql`update audit_event set type = 'x'`)).toMatch(/append-only/);
    expect(await msg(sql`delete from audit_event`)).toMatch(/append-only/);
  });

  it('detects tampering made by a privileged actor', async () => {
    const t2 = await makeTenant(dbs, 'tamper');
    for (let i = 0; i < 4; i++) await audit.append(t2.tenantId, { type: 'auth.login', actor, payload: { i } });
    const c = await dbs.ownerPool.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [t2.tenantId]);
      await c.query('alter table audit_event disable trigger audit_event_no_change');
      await c.query(`update audit_event set payload = '{"i": 99}' where seq = 2`);
      await c.query('alter table audit_event enable trigger audit_event_no_change');
      await c.query('commit');
    } finally {
      c.release();
    }
    expect(await audit.verify(t2.tenantId)).toMatchObject({ ok: false, brokenAtSeq: 2, reason: expect.stringContaining('hash mismatch') });
  });

  it('filters and exports CSV with formula-injection protection', async () => {
    const t3 = await makeTenant(dbs, 'csv');
    await audit.append(t3.tenantId, { type: 'auth.login_failed', actor, payload: { email: '=cmd|calc' } });
    await audit.append(t3.tenantId, { type: 'record.updated', actor, object: 'company', recordId: '44444444-4444-4444-8444-444444444444' });
    expect((await audit.query(t3.tenantId, { category: 'auth' })).data).toHaveLength(1);
    expect((await audit.query(t3.tenantId, { type: 'record.*' })).data).toHaveLength(1);
    expect((await audit.query(t3.tenantId, { object: 'company' })).data).toHaveLength(1);
    const csv = await audit.exportCsv(t3.tenantId);
    expect(csv.split('\r\n')[0]).toContain('seq,created_at');
    expect(csv).toContain('""');
  });

  it('consumes outbox events and trims updated payloads', async () => {
    const t4 = await makeTenant(dbs, 'outbox');
    const consumer = new AuditConsumer(audit);
    await consumer.handle({
      id: 'e1',
      tenantId: t4.tenantId,
      type: 'record.updated',
      object: 'person',
      recordId: '55555555-5555-4555-8555-555555555555',
      actor,
      payload: { before: { a: 1, secret: 's' }, after: { a: 2, secret: 's' }, changedFields: ['a'] },
    });
    const [r] = (await audit.query(t4.tenantId)).data;
    expect(r?.category).toBe('data');
    expect(r?.payload).toMatchObject({ before: { a: 1 }, after: { a: 2 }, outboxEventId: 'e1' });
    expect(JSON.stringify(r?.payload)).not.toContain('secret');
  });

  it('validates retention and cleans up expired rows without breaking verification', async () => {
    const t5 = await makeTenant(dbs, 'ret');
    await expect(audit.setRetention(t5.tenantId, 0)).rejects.toThrow();
    await expect(audit.setRetention(t5.tenantId, 2000)).rejects.toThrow();
    await audit.setRetention(t5.tenantId, 30);
    const old = new Date(Date.now() - 40 * 86400000);
    await audit.append(t5.tenantId, { type: 'auth.login', actor, at: old });
    await audit.append(t5.tenantId, { type: 'auth.login', actor, at: new Date(old.getTime() + 1000) });
    await audit.append(t5.tenantId, { type: 'auth.logout', actor });
    expect(await audit.cleanup()).toBeGreaterThanOrEqual(2);
    const v = await audit.verify(t5.tenantId);
    expect(v).toMatchObject({ ok: true, checked: 1, startSeq: 3, fromGenesis: false });
  });

  it('streams new events live', async () => {
    const t6 = await makeTenant(dbs, 'live');
    const got = new Promise<string>((resolve) => {
      const s = audit.stream(t6.tenantId).subscribe((r) => {
        s.unsubscribe();
        resolve(r.type);
      });
    });
    await new Promise((r) => setTimeout(r, 300));
    await audit.append(t6.tenantId, { type: 'export.created', actor });
    expect(await got).toBe('export.created');
  });
});
