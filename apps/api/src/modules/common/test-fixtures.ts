import { randomUUID } from 'node:crypto';
import { ALL_PERMISSION_FLAGS } from '@kasuwa/shared';
import { DbService } from '../../core/db/db.service';
import { loadConfig } from '../../core/config/config';
import type { RequestContext } from '../../core/request-context/request-context';

export type TestTenant = {
  tenantId: string;
  programmeId: string;
  members: { id: string; userId: string }[];
  objectIds: Record<string, string>;
  ctx: (memberIndex?: number, overrides?: Partial<RequestContext>) => RequestContext;
};

export function makeDbService(): DbService {
  return new DbService(loadConfig());
}

/** Inserts a tenant, one programme, `memberCount` members and minimal object metadata, as the table owner. */
export async function createTestTenant(dbs: DbService, opts: { memberCount?: number; objects?: string[] } = {}): Promise<TestTenant> {
  // The owner is still subject to FORCE RLS, so pin the tenant on one connection.
  const pool = await dbs.ownerPool.connect();
  const slug = `t${randomUUID().slice(0, 8)}`;
  const t = await pool.query('insert into tenant (slug, name) values ($1, $1) returning id', [slug]);
  const tenantId = t.rows[0].id as string;
  await pool.query("select set_config('app.tenant_id', $1, false), set_config('app.programme_ids', '*', false)", [tenantId]);
  const bu = await pool.query('insert into business_unit (tenant_id, name, is_default) values ($1, $2, true) returning id', [tenantId, 'BU']);
  const p = await pool.query('insert into programme (tenant_id, business_unit_id, name, slug, is_default) values ($1, $2, $3, $4, true) returning id', [
    tenantId, bu.rows[0].id, 'Main', 'main',
  ]);
  const members: TestTenant['members'] = [];
  for (let i = 0; i < (opts.memberCount ?? 2); i++) {
    const u = await pool.query('insert into "user" (email, password_hash, name) values ($1, $2, $3) returning id', [`${randomUUID()}@x.test`, 'x', `User ${i}`]);
    const m = await pool.query('insert into tenant_member (tenant_id, user_id) values ($1, $2) returning id', [tenantId, u.rows[0].id]);
    members.push({ id: m.rows[0].id, userId: u.rows[0].id });
  }
  const objectIds: Record<string, string> = {};
  for (const name of opts.objects ?? ['company', 'person']) {
    const o = await pool.query(
      `insert into object_metadata (tenant_id, universal_id, api_name, label_singular, label_plural, storage, table_name, is_system)
       values ($1, gen_random_uuid(), $2, $3, $4, 'table', $2, true) returning id`,
      [tenantId, name, name[0]!.toUpperCase() + name.slice(1), `${name[0]!.toUpperCase()}${name.slice(1)}s`],
    );
    objectIds[name] = o.rows[0].id;
  }
  const programmeId = p.rows[0].id as string;
  pool.release();
  return {
    tenantId, programmeId, members, objectIds,
    ctx: (i = 0, overrides = {}) => ({
      tenantId,
      userId: members[i]!.userId,
      memberId: members[i]!.id,
      programmeIds: '*',
      roleIds: [],
      permissionFlags: new Set<string>([...ALL_PERMISSION_FLAGS, 'UPLOAD_FILE', 'DOWNLOAD_FILE']),
      locale: 'en',
      timeZone: 'UTC',
      actor: { type: 'user', id: members[i]!.userId },
      ...overrides,
    }),
  };
}

export async function dropTestTenant(dbs: DbService, tenantId: string): Promise<void> {
  await dbs.ownerPool.query('delete from tenant where id = $1', [tenantId]);
}
