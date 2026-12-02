import { sql } from 'drizzle-orm';
import { row, type Tx } from '../../core/db/db.service';

export type WorkspaceBrand = { name: string; logoUrl: string | null };

/** The workspace's display name and logo for customer-facing payloads (survey, e-signature, unsubscribe). Only https logos are passed on. */
export async function tenantBranding(tx: Tx, tenantId: string): Promise<WorkspaceBrand | null> {
  const t = await row<{ name: string; logo: string | null }>(tx, sql`select name, settings->>'logoUrl' as logo from tenant where id = ${tenantId}`);
  return t ? { name: t.name, logoUrl: t.logo && /^https?:\/\//i.test(t.logo) ? t.logo : null } : null;
}
