import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { EngagementEvent } from '@kasuwa/shared';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { JourneysService } from './journeys.service';
import { ScoringService } from './scoring.service';

/** Marketing activity kind stored per person, and the engagement event journeys and segments know it by. */
export const ACTIVITY_KINDS = ['email_opened', 'email_clicked', 'form_submitted', 'page_visited', 'event_registered'] as const satisfies readonly EngagementEvent[];

@Injectable()
export class ActivityService {
  constructor(private readonly db: DbService, private readonly journeys: JourneysService, private readonly scoring: ScoringService) {}

  /**
   * Records one engagement. `refType+refId` make it idempotent (the same email event or submission never counts twice).
   * Returns true when it was new; then journeys waiting on it are resumed and the score is refreshed.
   */
  async record(tx: Tx, tenantId: string, personId: string, kind: EngagementEvent, a: { refType?: string; refId?: string; detail?: Record<string, unknown>; at?: Date } = {}): Promise<boolean> {
    const r = await row<{ id: string }>(tx, sql`insert into marketing_activity (tenant_id, person_id, kind, ref_type, ref_id, detail, occurred_at)
      values (${tenantId}, ${personId}, ${kind}, ${a.refType ?? null}, ${a.refId ?? null}, ${JSON.stringify(a.detail ?? {})}::jsonb, ${(a.at ?? new Date()).toISOString()})
      on conflict do nothing returning id`);
    return !!r;
  }

  /** After the surrounding transaction commits: resume waiting journeys, offer event-entry journeys, refresh the score. */
  async afterRecord(tenantId: string, personId: string, kind: EngagementEvent, detail: Record<string, unknown> = {}): Promise<void> {
    await this.journeys.onEvent(tenantId, personId, kind, detail);
    await this.scoring.recomputePerson(tenantId, personId).catch(() => undefined);
  }

  /**
   * Cron: copies human email opens and clicks (campaigns and journey mail) into marketing_activity.
   * Idempotent through the unique activity reference, so overlapping windows are fine.
   */
  async syncEmailActivity(tenantId: string, sinceHours = 48): Promise<number> {
    const ctx = systemContext(tenantId);
    const fresh = await this.db.withTenantTx(ctx, (tx) =>
      rows<{ person_id: string; kind: string; id: string; step_id: string | null; campaign_id: string | null; journey_id: string | null; occurred_at: string }>(tx, sql`
        insert into marketing_activity (tenant_id, person_id, kind, ref_type, ref_id, detail, occurred_at)
        select e.tenant_id, coalesce(cd.person_id, js.person_id), case e.kind when 'open' then 'email_opened' else 'email_clicked' end, 'email_event', e.id::text,
               jsonb_strip_nulls(jsonb_build_object('stepId', js.step_id, 'journeyId', js.journey_id, 'campaignId', cd.campaign_id)), e.created_at
        from email_event e
        left join campaign_delivery cd on cd.id = e.delivery_id
        left join journey_send js on js.id = e.delivery_id
        where e.tenant_id = ${tenantId} and e.kind in ('open', 'click') and not e.is_bot and e.created_at > now() - make_interval(hours => ${sinceHours})
          and coalesce(cd.person_id, js.person_id) is not null
        on conflict do nothing
        returning person_id, kind, id, detail->>'stepId' as step_id, detail->>'campaignId' as campaign_id, detail->>'journeyId' as journey_id, occurred_at`),
    );
    for (const f of fresh) await this.afterRecord(tenantId, f.person_id, f.kind as EngagementEvent, { stepId: f.step_id, campaignId: f.campaign_id });
    return fresh.length;
  }
}
