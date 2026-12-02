import { sql } from 'drizzle-orm';
import { row, type Tx } from '../../core/db/db.service';

export type WorkspaceBrand = { name: string; logoUrl: string | null; privacyPolicyUrl: string | null; termsUrl: string | null };

const https = (u?: string | null): string | null => (u && /^https?:\/\//i.test(u) ? u : null);

/** The workspace's display name, logo and policy links for customer-facing payloads (survey, e-signature, unsubscribe). Only http(s) addresses are passed on. */
export async function tenantBranding(tx: Tx, tenantId: string): Promise<WorkspaceBrand | null> {
  const t = await row<{ name: string; logo: string | null; privacy: string | null; terms: string | null }>(tx, sql`select name, settings->>'logoUrl' as logo, settings->'legal'->>'privacyPolicyUrl' as privacy, settings->'legal'->>'termsUrl' as terms from tenant where id = ${tenantId}`);
  return t ? { name: t.name, logoUrl: https(t.logo), privacyPolicyUrl: https(t.privacy), termsUrl: https(t.terms) } : null;
}
