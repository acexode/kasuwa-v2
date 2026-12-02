import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { tenantBranding } from '../workspace/tenant-branding';
import { withTenantOwnerTx } from '../mail-common/owner-tx';
import { CAMPAIGN_SECRET } from './campaigns.service';
import { verifyUnsubscribe } from './unsubscribe-token';

export type Preferences = {
  workspace: { name: string; logoUrl: string | null; privacyPolicyUrl?: string | null; termsUrl?: string | null } | null;
  email: string;
  suppressed: boolean;
  topics: { id: string; name: string; description: string | null; subscribed: boolean }[];
  currentTopicId: string | null;
};

/** Backs the public preference page, the List-Unsubscribe link and RFC 8058 one-click POST. No session: the signed token is the credential. */
@Injectable()
export class UnsubscribeService {
  constructor(private readonly db: DbService, @Inject(CAMPAIGN_SECRET) private readonly secret: string) {}

  async preferences(token: string): Promise<Preferences> {
    const p = verifyUnsubscribe(this.secret, token);
    return withTenantOwnerTx(this.db, p.t, async (tx) => {
      const topics = await rows<{ id: string; name: string; description: string | null; off: boolean }>(
        tx,
        sql`select t.id, t.name, t.description, exists (select 1 from topic_unsubscribe u where u.topic_id = t.id and u.email = ${p.e}) as off from unsubscribe_topic t where t.tenant_id = ${p.t} order by t.name`,
      );
      const sup = await row(tx, sql`select 1 from email_suppression where tenant_id = ${p.t} and email = ${p.e}`);
      return { workspace: await tenantBranding(tx, p.t), email: p.e, suppressed: !!sup, topics: topics.map((t) => ({ id: t.id, name: t.name, description: t.description, subscribed: !t.off && !sup })), currentTopicId: p.topic ?? null };
    });
  }

  /** `topicId` unsubscribes from one topic; omitted means all marketing mail (tenant-wide suppression). */
  async unsubscribe(token: string, topicId?: string | null): Promise<void> {
    const p = verifyUnsubscribe(this.secret, token);
    await withTenantOwnerTx(this.db, p.t, async (tx) => {
      if (topicId) {
        if (!(await row(tx, sql`select 1 from unsubscribe_topic where id = ${topicId} and tenant_id = ${p.t} and not always_sent`))) throw new Error('Unknown topic');
        await tx.execute(sql`insert into topic_unsubscribe (tenant_id, topic_id, email) values (${p.t}, ${topicId}, ${p.e}) on conflict do nothing`);
      } else {
        await tx.execute(sql`insert into email_suppression (tenant_id, email, reason) values (${p.t}, ${p.e}, 'unsubscribe') on conflict do nothing`);
      }
      if (p.d) {
        await tx.execute(sql`update campaign_delivery set unsubscribed_at = coalesce(unsubscribed_at, now()) where id = ${p.d}`);
        await tx.execute(sql`insert into email_event (tenant_id, kind, delivery_id, detail) values (${p.t}, 'unsubscribe', ${p.d}, ${JSON.stringify({ topicId: topicId ?? null })}::jsonb)`);
      }
    });
  }

  /** One-click (List-Unsubscribe-Post): scoped to the campaign topic when it has one, else everything. */
  async oneClick(token: string): Promise<void> {
    const p = verifyUnsubscribe(this.secret, token);
    await this.unsubscribe(token, p.topic ?? null);
  }

  async resubscribe(token: string, topicId?: string | null): Promise<void> {
    const p = verifyUnsubscribe(this.secret, token);
    await withTenantOwnerTx(this.db, p.t, async (tx) => {
      if (topicId) await tx.execute(sql`delete from topic_unsubscribe where topic_id = ${topicId} and email = ${p.e}`);
      else await tx.execute(sql`delete from email_suppression where tenant_id = ${p.t} and email = ${p.e} and reason = 'unsubscribe'`);
    });
  }
}
