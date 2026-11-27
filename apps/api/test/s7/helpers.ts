import { randomUUID } from 'node:crypto';
import { loadConfig } from '../../src/core/config/config';
import { DbService } from '../../src/core/db/db.service';
import { RequestContext, systemContext } from '../../src/core/request-context/request-context';
import { ALL_PERMISSION_FLAGS } from '@kasuwa/shared';
import { createRedis } from '../../src/modules/usage/redis';

export function makeDb(): DbService {
  return new DbService(loadConfig());
}

export type TestTenant = { tenantId: string; memberId: string; userId: string; ctx: RequestContext };

/** Creates a tenant, a user and an admin member through the owner pool. */
export async function makeTenant(dbs: DbService, label = 't'): Promise<TestTenant> {
  const slug = `${label}-${randomUUID().slice(0, 8)}`;
  const tenantId = randomUUID();
  const userId = randomUUID();
  const memberId = randomUUID();
  const q = (text: string, p: unknown[]) => dbs.ownerPool.query(text, p);
  await q(`insert into tenant (id, slug, name) values ($1,$2,$3)`, [tenantId, slug, slug]);
  await q(`insert into "user" (id, email, password_hash, name) values ($1,$2,'x',$3)`, [userId, `${slug}@example.com`, slug]);
  const c = await dbs.ownerPool.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    await c.query(`insert into tenant_member (id, tenant_id, user_id) values ($1,$2,$3)`, [memberId, tenantId, userId]);
    await c.query('commit');
  } finally {
    c.release();
  }
  const ctx: RequestContext = { ...systemContext(tenantId), userId, memberId, actor: { type: 'user', id: userId }, permissionFlags: new Set(ALL_PERMISSION_FLAGS) };
  return { tenantId, memberId, userId, ctx };
}

export function makeRedis() {
  return createRedis();
}
