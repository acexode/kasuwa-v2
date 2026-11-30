import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../core/db/db.service';
import type { Actor } from '../../core/request-context/request-context';

/** Marketing domain events on the platform outbox (workflow triggers and webhooks listen to these). */
export async function emitMarketing(tx: Tx, tenantId: string, actor: Actor, type: string, object: string | null, recordId: string | null, payload: Record<string, unknown>): Promise<void> {
  await tx.execute(sql`insert into outbox_event (id, tenant_id, type, object, record_id, payload, actor)
    values (${randomUUID()}, ${tenantId}, ${type}, ${object}, ${recordId}, ${JSON.stringify(payload)}::jsonb, ${JSON.stringify(actor)}::jsonb)`);
}
