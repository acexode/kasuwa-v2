import { sql } from 'drizzle-orm';
import { uuidv7 } from '@kasuwa/shared';
import type { Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';

/**
 * Writes a timeline row directly (S4's timeline type registration API does not exist yet).
 * Names: `approval.submitted|approved|rejected|recalled|escalated`, `stage.changed`.
 */
export async function writeTimeline(tx: Tx, ctx: Pick<RequestContext, 'tenantId' | 'actor' | 'userName'>, a: { name: string; targetObject: string; targetId: string; properties: Record<string, unknown> }): Promise<void> {
  const source = ({ user: 'MANUAL', api_key: 'API', agent: 'AGENT', workflow: 'WORKFLOW' } as Record<string, string>)[ctx.actor.type] ?? 'SYSTEM';
  const actor = JSON.stringify({ source, id: ctx.actor.id, name: ctx.userName ?? '' });
  await tx.execute(sql`insert into timeline_activity (id, tenant_id, name, properties, target_object, target_id, created_by, updated_by)
    values (${uuidv7()}, ${ctx.tenantId}, ${a.name}, ${JSON.stringify(a.properties)}::jsonb, ${a.targetObject}, ${a.targetId}, ${actor}::jsonb, ${actor}::jsonb)`);
}
