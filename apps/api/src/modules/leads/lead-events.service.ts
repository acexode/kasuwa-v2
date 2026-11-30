import { Injectable } from '@nestjs/common';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent, RecordCreatedPayload, RecordUpdatedPayload } from '../../core/events/events.types';
import { NotificationService } from '../notifications/notifications.service';

const nameOf = (r: Record<string, unknown>): string => {
  const n = (r.name ?? {}) as { firstName?: string; lastName?: string };
  return `${n.firstName ?? ''} ${n.lastName ?? ''}`.trim() || String(r.companyName ?? 'New lead');
};

/** Tells the new owner about a lead, whether it arrived assigned or was reassigned later. */
@Injectable()
export class LeadEvents {
  constructor(private readonly notifications: NotificationService) {}

  @OnKasuwaEvent('record.created', { object: 'lead' })
  async created(e: KasuwaEvent<RecordCreatedPayload>): Promise<void> {
    const owner = e.payload.record.ownerId as string | undefined;
    if (!owner) return;
    await this.notifications.notify(e.tenantId, {
      memberIds: [owner], type: 'lead.assigned', title: 'A lead was assigned to you', body: nameOf(e.payload.record),
      link: `/objects/lead/${e.recordId}`, data: { leadId: e.recordId },
    });
  }

  @OnKasuwaEvent('record.updated', { object: 'lead' })
  async updated(e: KasuwaEvent<RecordUpdatedPayload>): Promise<void> {
    const owner = e.payload.after.ownerId as string | undefined;
    if (!owner || !e.payload.changedFields.includes('ownerId') || e.payload.after.isConverted) return;
    await this.notifications.notify(e.tenantId, {
      memberIds: [owner], type: 'lead.assigned', title: 'A lead was assigned to you', body: nameOf(e.payload.after),
      link: `/objects/lead/${e.recordId}`, data: { leadId: e.recordId },
    });
  }
}
