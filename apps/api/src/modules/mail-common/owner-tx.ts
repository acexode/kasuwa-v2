import { sql } from 'drizzle-orm';
import type { DbService, Tx } from '../../core/db/db.service';

/**
 * Public, unauthenticated endpoints (tracking pixel, unsubscribe page, booking page) have no session.
 * They resolve the tenant from a signed or random token and then run on the owner pool with
 * `app.tenant_id` set, so forced RLS still scopes every query to that single tenant.
 */
export async function withTenantOwnerTx<T>(db: DbService, tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.ownerDb.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true), set_config('app.programme_ids', '*', true)`);
    return fn(tx);
  });
}
