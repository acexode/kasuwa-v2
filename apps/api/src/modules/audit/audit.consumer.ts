import { Injectable } from '@nestjs/common';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../core/events/events.types';
import { AuditService, categoryOf } from './audit.service';

/** Shape of an outbox event as delivered to subscribers (ARCHITECTURE section 8). */
export type OutboxEventLike = {
  id: string;
  tenantId: string;
  type: string;
  object?: string | null;
  recordId?: string | null;
  payload?: Record<string, unknown>;
  actor: { type: string; id: string };
  createdAt?: string | Date;
};

/**
 * Turns outbox events into audit rows. The foundation's dispatcher calls `handle()` for every event
 * (register it with `@OnKasuwaEvent('*')` when that decorator lands). Event names consumed:
 *   record.created|updated|deleted|restored|destroyed
 *   auth.login | auth.logout | auth.login_failed          (S1 emits)
 *   admin.* config.* role.* member.* metadata.*             (settings changes)
 *   impersonation.started | impersonation.ended
 *   export.created | file.downloaded | sensitive_field.viewed
 */
@Injectable()
export class AuditConsumer {
  constructor(private readonly audit: AuditService) {}

  /** Subscribed to every outbox event; runs in the worker process. */
  @OnKasuwaEvent('*')
  async onEvent(e: KasuwaEvent): Promise<void> {
    await this.handle(e);
  }

  async handle(e: OutboxEventLike): Promise<void> {
    const payload = { ...(e.payload ?? {}) };
    // `updated` events carry full before/after; keep only what changed to keep the log compact and avoid leaking untouched PII.
    if (e.type === 'record.updated' && Array.isArray(payload.changedFields)) {
      const fields = payload.changedFields as string[];
      const pick = (o: unknown) => Object.fromEntries(fields.map((f) => [f, (o as Record<string, unknown> | undefined)?.[f]]));
      payload.before = pick(payload.before);
      payload.after = pick(payload.after);
    }
    await this.audit.append(e.tenantId, {
      type: e.type,
      category: categoryOf(e.type),
      actor: e.actor,
      object: e.object ?? null,
      recordId: e.recordId ?? null,
      payload: { ...payload, outboxEventId: e.id },
      at: e.createdAt ? new Date(e.createdAt) : undefined,
    });
  }
}
