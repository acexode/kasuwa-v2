import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import type { PermissionService } from '../../core/permissions/permission.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';

/**
 * Rebuilds the request context of a tenant member outside an HTTP request (what `TenantGuard` does), so background
 * work done on someone's behalf (scheduled reports, delivery on a user's account) runs with that person's
 * permissions and programme reach, not as `system`. Returns null when the member is gone or inactive.
 */
export async function memberContext(db: DbService, permissions: PermissionService, tenantId: string, memberId: string): Promise<RequestContext | null> {
  const pre: RequestContext = { ...systemContext(tenantId, { type: 'user', id: memberId }), memberId, programmeIds: [], roleIds: [], permissionFlags: new Set() };
  const ctx = await db.withTenantTx(pre, async (tx) => {
    const m = await row<{ user_id: string; status: string }>(tx, sql`select user_id, status from tenant_member where id = ${memberId}`);
    if (!m || m.status !== 'active') return null;
    const g = await permissions.loadActorGrants(tx, tenantId, 'member', memberId);
    const progs = await rows<{ programme_id: string }>(tx, sql`select programme_id from programme_member where user_id = ${m.user_id}`);
    return { ...pre, userId: m.user_id, roleIds: g.roleIds, permissionFlags: g.flags, programmeIds: g.accessAllProgrammes ? ('*' as const) : progs.map((p) => p.programme_id) };
  });
  if (!ctx) return null;
  const u = await row<{ name: string; locale: string; time_zone: string }>(db.db, sql`select name, locale, time_zone from "user" where id = ${ctx.userId}`);
  const full = { ...ctx, locale: u?.locale ?? ctx.locale, timeZone: u?.time_zone ?? ctx.timeZone, userName: u?.name ?? '' };
  await permissions.prime(full);
  return full;
}
