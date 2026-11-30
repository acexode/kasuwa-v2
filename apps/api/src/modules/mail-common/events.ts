import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../core/db/db.service';
import type { Actor } from '../../core/request-context/request-context';

/** S6 domain events written to the platform outbox (same transaction as the data change). */
export type MailEventType = 'email.received' | 'email.sent' | 'record.created' | 'calendar.booked' | 'calendar.event_created' | 'campaign.sent' | 'record.created';

export async function emitMailEvent(
  tx: Tx,
  tenantId: string,
  actor: Actor,
  type: MailEventType,
  object: string | null,
  recordId: string | null,
  payload: Record<string, unknown>,
): Promise<void> {
  await tx.execute(sql`insert into outbox_event (id, tenant_id, type, object, record_id, payload, actor)
    values (${randomUUID()}, ${tenantId}, ${type}, ${object}, ${recordId}, ${JSON.stringify(payload)}::jsonb, ${JSON.stringify(actor)}::jsonb)`);
}
