import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { uuidv7 } from '@kasuwa/shared';
import type { Tx } from '../db/db.service';
import type { Actor, RequestContext } from '../request-context/request-context';
import type { KasuwaEventType } from './events.types';

export type EmitInput = {
  type: KasuwaEventType;
  object?: string | null;
  recordId?: string | null;
  payload?: Record<string, unknown>;
};

/**
 * Writes events to the outbox in the caller's transaction (so an event exists iff the data change committed).
 * A dispatcher later publishes them to the `events` queue; subscribers use `@OnKasuwaEvent`.
 */
@Injectable()
export class OutboxService {
  async emit(tx: Tx, ctx: Pick<RequestContext, 'tenantId' | 'actor' | 'causation'>, input: EmitInput, actorName?: string): Promise<string> {
    const causation = ctx.actor.type === 'workflow' ? ctx.causation : undefined;
    const payload = causation && input.type.startsWith('record.') ? { ...input.payload, causation } : input.payload;
    return this.emitFor(tx, ctx.tenantId, ctx.actor, { ...input, payload }, actorName);
  }

  async emitFor(tx: Tx, tenantId: string, actor: Actor, input: EmitInput, actorName?: string): Promise<string> {
    const id = uuidv7();
    const actorJson = JSON.stringify(actorName ? { ...actor, name: actorName } : actor);
    await tx.execute(sql`insert into outbox_event (id, tenant_id, type, object, record_id, payload, actor)
      values (${id}, ${tenantId}, ${input.type}, ${input.object ?? null}, ${input.recordId ?? null}, ${JSON.stringify(input.payload ?? {})}::jsonb, ${actorJson}::jsonb)`);
    return id;
  }
}
