import { randomUUID } from 'node:crypto';
import { Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PUBLIC_BASE_URL } from '../mail-common/tokens';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { normalizeEmail, isValidEmail } from '../mail-common/addresses';
import { emitMailEvent } from '../mail-common/events';
import { json } from '../mail-common/sql';
import { MAILER, type Mailer } from '../messaging/mailer/mailer';
import { renderMergeFields } from '../messaging/merge-fields';
import { TrackingService } from '../messaging/tracking.service';
import { UsageService } from '../usage/usage.service';
import { SendingPolicyService } from '../messaging/sending-policy.service';
import { applyDynamicBlocks, Design, hasDynamicBlocks, htmlToText, renderDesign, rulesIn, sanitizeEmailHtml, tagUtm, UtmSettings, withPreheader } from '@kasuwa/shared';
import { signUnsubscribe } from './unsubscribe-token';

export const CAMPAIGN_SECRET = Symbol('CAMPAIGN_SECRET');

export type CampaignInput = {
  name: string; subject: string; bodyHtml?: string; fromEmail?: string; fromName?: string; replyTo?: string;
  listId?: string | null; topicId?: string; throttlePerMinute?: number;
  /** Audience is exactly one of: a list, a segment, or an event's attendees. Setting one clears the others. */
  segmentId?: string | null; eventAudience?: EventAudience | null;
  preheader?: string | null; plainText?: string | null;
  /** Designer document. When present `bodyHtml` is ignored and rendered from it on the server. */
  design?: unknown; utm?: unknown;
};

export type EventAudience = { eventId: string; status: 'registered' | 'confirmed' | 'checked_in' | 'no_show' };
/** Who a segment or event campaign goes to, resolved by the marketing module (consent, suppression, frequency cap live there). */
export type AudienceResolver = (tx: Tx, tenantId: string, a: { segmentId: string | null; eventAudience: EventAudience | null }) => Promise<{ email: string; personId: string | null }[]>;

export type CampaignStats = {
  recipients: number; queued: number; sent: number; delivered: number; opened: number; clicked: number;
  bounced: number; complained: number; unsubscribed: number; suppressed: number; failed: number;
};

type CampaignRow = {
  id: string; tenant_id: string; name: string; subject: string; body_html: string; from_email: string; from_name: string | null; reply_to: string | null;
  list_id: string | null; topic_id: string | null; status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'cancelled'; scheduled_at: string | null; throttle_per_minute: number;
  segment_id: string | null; event_audience: EventAudience | null; preheader: string | null; plain_text: string | null; design: unknown; utm: unknown;
  parent_campaign_id: string | null; resend_kind: 'non_openers' | null;
};

@Injectable()
export class CampaignsService {
  constructor(
    private readonly db: DbService,
    @Inject(MAILER) private readonly mailer: Mailer,
    private readonly tracking: TrackingService,
    @Inject(CAMPAIGN_SECRET) private readonly secret: string,
    @Optional() @Inject(PUBLIC_BASE_URL) private readonly publicBaseUrl: string = process.env.PUBLIC_BASE_URL ?? 'http://localhost:4100',
    // Settings > Usage limits on `email_sent` apply to every campaign email.
    @Optional() private readonly usage?: UsageService,
    @Optional() private readonly policy?: SendingPolicyService,
  ) {}

  private audienceResolver: AudienceResolver | null = null;

  /** The marketing module registers how segments and event audiences are resolved (this module cannot import it). */
  registerAudienceResolver(fn: AudienceResolver): void {
    this.audienceResolver = fn;
  }

  /**
   * The HTML that is stored and sent. A designer document is validated and rendered here, so what goes out is always built by our
   * renderer; raw HTML (code view, import) is stripped of scripts, forms and event handlers.
   */
  static buildContent(i: { design?: unknown; bodyHtml?: string }): { design: Design | null; html: string } {
    if (i.design !== undefined && i.design !== null) {
      const d = Design.safeParse(i.design);
      if (!d.success) throw badRequest('The email design is not valid', d.error.issues.map((x) => ({ field: `design.${x.path.join('.')}`, message: x.message })));
      return { design: d.data, html: renderDesign(d.data) };
    }
    return { design: null, html: sanitizeEmailHtml(i.bodyHtml ?? '') };
  }

  private static utmOf(v: unknown): UtmSettings | null {
    if (v === undefined || v === null) return null;
    const r = UtmSettings.safeParse(v);
    if (!r.success) throw badRequest('The UTM settings are not valid', r.error.issues.map((x) => ({ field: `utm.${x.path.join('.')}`, message: x.message })));
    return r.data;
  }

  // Lists ------------------------------------------------------------------
  createList(ctx: RequestContext, name: string): Promise<{ id: string; name: string }> {
    return this.db.withTenantTx(ctx, async (tx) => (await row<{ id: string; name: string }>(tx, sql`insert into campaign_list (tenant_id, name) values (${ctx.tenantId}, ${name}) returning id, name`))!);
  }

  listLists(ctx: RequestContext): Promise<{ id: string; name: string; members: number }[]> {
    return this.db.withTenantTx(ctx, (tx) =>
      rows(tx, sql`select l.id, l.name, (select count(*)::int from campaign_list_member m where m.list_id = l.id) as members from campaign_list l where l.tenant_id = ${ctx.tenantId} order by l.created_at`),
    );
  }

  /** Adds emails (deduped, validated); returns how many were new. */
  async addMembers(ctx: RequestContext, listId: string, members: { email: string; mergeData?: Record<string, unknown>; personId?: string }[]): Promise<{ added: number; invalid: string[] }> {
    const invalid: string[] = [];
    let added = 0;
    await this.db.withTenantTx(ctx, async (tx) => {
      for (const m of members) {
        const email = normalizeEmail(m.email);
        if (!isValidEmail(email)) {
          invalid.push(m.email);
          continue;
        }
        const r = await tx.execute(sql`insert into campaign_list_member (tenant_id, list_id, email, person_id, merge_data) values (${ctx.tenantId}, ${listId}, ${email}, ${m.personId ?? null}, ${json(m.mergeData ?? {})}) on conflict do nothing`);
        added += r.rowCount ?? 0;
      }
    });
    return { added, invalid };
  }

  /** Audience from people (e.g. the result of a saved view): uses each person's primary email. */
  async addPeople(ctx: RequestContext, listId: string, personIds: string[]): Promise<{ added: number; skippedNoEmail: number }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const people = await rows<{ id: string; email: string | null }>(tx, sql`select id, emails->>'primaryEmail' as email from person where tenant_id = ${ctx.tenantId} and deleted_at is null and id in (select jsonb_array_elements_text(${JSON.stringify(personIds)}::jsonb)::uuid)`);
      let added = 0;
      for (const p of people.filter((x) => x.email)) {
        const r = await tx.execute(sql`insert into campaign_list_member (tenant_id, list_id, email, person_id) values (${ctx.tenantId}, ${listId}, ${normalizeEmail(p.email!)}, ${p.id}) on conflict do nothing`);
        added += r.rowCount ?? 0;
      }
      return { added, skippedNoEmail: people.filter((x) => !x.email).length + (personIds.length - people.length) };
    });
  }

  // Topics -----------------------------------------------------------------
  createTopic(ctx: RequestContext, name: string, description?: string, alwaysSent?: boolean) {
    return this.db.withTenantTx(ctx, async (tx) => (await row<{ id: string; name: string; description: string | null; alwaysSent: boolean }>(tx, sql`insert into unsubscribe_topic (tenant_id, name, description, always_sent) values (${ctx.tenantId}, ${name}, ${description ?? null}, ${alwaysSent ?? false}) returning id, name, description, always_sent as "alwaysSent"`))!);
  }

  /** Topics with how many people can still be emailed (people with an address, minus suppressed and opted-out) and how many opted out. */
  listTopics(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const reachable = Number((await row<{ n: string }>(tx, sql`select count(*) as n from person p where p.tenant_id = ${ctx.tenantId} and p.deleted_at is null and nullif(p.emails->>'primaryEmail', '') is not null and not exists (select 1 from email_suppression s where s.tenant_id = p.tenant_id and s.email = lower(p.emails->>'primaryEmail'))`))?.n ?? 0);
      const list = await rows<{ id: string; name: string; description: string | null; alwaysSent: boolean; optedOut: string }>(tx, sql`select t.id, t.name, t.description, t.always_sent as "alwaysSent", (select count(*) from topic_unsubscribe u where u.topic_id = t.id) as "optedOut" from unsubscribe_topic t where t.tenant_id = ${ctx.tenantId} order by t.always_sent, t.name`);
      return list.map((t) => ({ ...t, optedOut: Number(t.optedOut), subscribed: t.alwaysSent ? reachable : Math.max(0, reachable - Number(t.optedOut)) }));
    });
  }

  /** Delivered, bounced and spam-reported shares of the last 30 days of campaign email. `null` rates mean nothing was sent. */
  async sendingHealth(ctx: RequestContext) {
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ total: string; bounced: string; complained: string }>(tx, sql`select count(*) as total, count(*) filter (where status = 'bounced') as bounced, count(*) filter (where status = 'complained') as complained from campaign_delivery where tenant_id = ${ctx.tenantId} and sent_at > now() - interval '30 days' and status in ('sent', 'delivered', 'bounced', 'complained')`));
    const total = Number(r?.total ?? 0);
    const pct = (n: number) => (total ? Math.round((n / total) * 10000) / 100 : null);
    const bounced = Number(r?.bounced ?? 0);
    const complained = Number(r?.complained ?? 0);
    return { sent: total, deliveredPct: pct(total - bounced - complained), bouncedPct: pct(bounced), complainedPct: pct(complained), bounceLimitPct: 5, complaintLimitPct: 0.3 };
  }

  async updateTopic(ctx: RequestContext, id: string, p: { name?: string; description?: string | null; alwaysSent?: boolean }) {
    const r = await this.db.withTenantTx(ctx, (tx) =>
      row<{ id: string; name: string; description: string | null; alwaysSent: boolean }>(tx, sql`update unsubscribe_topic set name = coalesce(${p.name ?? null}, name), description = case when ${p.description !== undefined} then ${p.description ?? null} else description end, always_sent = coalesce(${p.alwaysSent ?? null}, always_sent) where id = ${id} and tenant_id = ${ctx.tenantId} returning id, name, description, always_sent as "alwaysSent"`),
    );
    if (!r) throw new NotFoundException('Topic not found');
    return r;
  }

  async addSuppression(ctx: RequestContext, email: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into email_suppression (tenant_id, email, reason) values (${ctx.tenantId}, ${normalizeEmail(email)}, 'manual') on conflict do nothing`));
  }

  listTopicUnsubscribes(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) => rows<{ email: string; topic_id: string; topic_name: string; created_at: string }>(tx, sql`select u.email, u.topic_id, t.name as topic_name, u.created_at from topic_unsubscribe u join unsubscribe_topic t on t.id = u.topic_id where u.tenant_id = ${ctx.tenantId} order by u.created_at desc limit 500`));
  }

  async deleteTopic(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from unsubscribe_topic where id = ${id} and tenant_id = ${ctx.tenantId}`));
  }

  // Campaigns --------------------------------------------------------------
  /** A campaign without its own sender uses the workspace default sender and reply-to (Settings > Email > Sending settings). */
  async create(ctx: RequestContext, i: CampaignInput): Promise<{ id: string }> {
    const content = CampaignsService.buildContent(i);
    const utm = CampaignsService.utmOf(i.utm);
    return this.db.withTenantTx(ctx, async (tx) => {
      const ws = this.policy ? await this.policy.getIn(tx, ctx.tenantId) : null;
      const fromEmail = i.fromEmail ?? ws?.defaultFromEmail;
      if (!fromEmail) throw badRequest('Add a sender address, or set a default sender in Settings > Email > Sending settings.', [{ field: 'fromEmail', message: 'required' }]);
      const fromName = i.fromName ?? (i.fromEmail ? null : ws?.defaultFromName ?? null);
      if ([i.listId, i.segmentId, i.eventAudience].filter(Boolean).length > 1) throw badRequest('Pick one audience: a list, a segment or an event', [{ field: 'audience', message: 'one_audience' }]);
      return (await row<{ id: string }>(tx, sql`insert into message_campaign (tenant_id, name, subject, body_html, from_email, from_name, reply_to, list_id, topic_id, throttle_per_minute, segment_id, event_audience, preheader, plain_text, design, utm, created_by)
        values (${ctx.tenantId}, ${i.name}, ${i.subject}, ${content.html}, ${normalizeEmail(fromEmail)}, ${fromName}, ${i.replyTo ?? ws?.replyTo ?? null}, ${i.listId ?? null}, ${i.topicId ?? null}, ${i.throttlePerMinute ?? 600},
          ${i.segmentId ?? null}, ${i.eventAudience ? JSON.stringify(i.eventAudience) : null}::jsonb, ${i.preheader?.trim() || null}, ${i.plainText?.trim() || null}, ${content.design ? JSON.stringify(content.design) : null}::jsonb, ${utm ? JSON.stringify(utm) : null}::jsonb, ${ctx.memberId ?? null}) returning id`))!;
    });
  }

  /** Edits a draft. Fields left out are kept; `null` clears preheader, plain text and the audience kinds. A new audience replaces the old one. */
  async update(ctx: RequestContext, id: string, i: Partial<CampaignInput>): Promise<void> {
    const has = (k: keyof CampaignInput) => i[k] !== undefined;
    const content = has('design') || has('bodyHtml') ? CampaignsService.buildContent(i) : null;
    const utm = CampaignsService.utmOf(i.utm);
    const audienceTouched = has('listId') || has('segmentId') || has('eventAudience');
    if ([i.listId, i.segmentId, i.eventAudience].filter(Boolean).length > 1) throw badRequest('Pick one audience: a list, a segment or an event', [{ field: 'audience', message: 'one_audience' }]);
    await this.db.withTenantTx(ctx, (tx) =>
      tx.execute(sql`update message_campaign set name = coalesce(${i.name ?? null}, name), subject = coalesce(${i.subject ?? null}, subject), body_html = coalesce(${content?.html ?? null}, body_html),
        design = case when ${!!content} then ${content?.design ? JSON.stringify(content.design) : null}::jsonb else design end,
        from_email = coalesce(${i.fromEmail ? normalizeEmail(i.fromEmail) : null}, from_email), from_name = coalesce(${i.fromName ?? null}, from_name), reply_to = coalesce(${i.replyTo ?? null}, reply_to),
        list_id = case when ${audienceTouched} then ${i.listId ?? null}::uuid else list_id end,
        segment_id = case when ${audienceTouched} then ${i.segmentId ?? null}::uuid else segment_id end,
        event_audience = case when ${audienceTouched} then ${i.eventAudience ? JSON.stringify(i.eventAudience) : null}::jsonb else event_audience end,
        preheader = case when ${has('preheader')} then ${i.preheader?.trim() || null} else preheader end,
        plain_text = case when ${has('plainText')} then ${i.plainText?.trim() || null} else plain_text end,
        utm = case when ${has('utm')} then ${utm ? JSON.stringify(utm) : null}::jsonb else utm end,
        topic_id = coalesce(${i.topicId ?? null}, topic_id), throttle_per_minute = coalesce(${i.throttlePerMinute ?? null}, throttle_per_minute), updated_at = now()
        where id = ${id} and tenant_id = ${ctx.tenantId} and status = 'draft'`),
    );
  }

  list(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, name, subject, status, scheduled_at, sent_at, list_id, topic_id, segment_id, event_audience, preheader, parent_campaign_id, created_at from message_campaign where tenant_id = ${ctx.tenantId} and broadcast_id is null and event_reminder_id is null order by created_at desc`));
  }

  get(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, (tx) => row<CampaignRow>(tx, sql`select * from message_campaign where id = ${id} and tenant_id = ${ctx.tenantId}`));
  }

  /** Schedules (or starts immediately when `at` is omitted/past). Fails without a list or recipients. */
  /** Once a workspace registers sending domains (Settings > Channels > Sending domains), mail may only go out from a verified one. */
  private async senderBlocked(tx: Tx, fromEmail: string): Promise<boolean> {
    const domains = await rows<{ domain: string; status: string }>(tx, sql`select domain, status from sending_domain`);
    if (domains.length === 0) return false;
    const d = fromEmail.split('@')[1]?.toLowerCase();
    return !domains.some((x) => x.domain.toLowerCase() === d && x.status === 'verified');
  }

  async schedule(ctx: RequestContext, id: string, at?: Date, afterMaterialise?: (tx: Tx, campaignId: string) => Promise<void>): Promise<{ status: string; recipients: number; suppressed: number }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const c = await row<CampaignRow>(tx, sql`select * from message_campaign where id = ${id} and tenant_id = ${ctx.tenantId} for update`);
      if (!c) throw new Error('Campaign not found');
      if (c.status !== 'draft') throw new Error(`Campaign is ${c.status}, only drafts can be scheduled`);
      if (!c.list_id && !c.segment_id && !c.event_audience && !c.parent_campaign_id) throw new Error('Campaign has no audience: pick a list, a segment or an event');
      if (await this.senderBlocked(tx, c.from_email)) throw badRequest('The sender address is on a domain that is not verified yet. Verify it in Settings > Sending domains.', [{ field: 'fromEmail', message: 'sender_domain_not_verified' }]);
      const mat = await this.materialize(tx, c);
      if (mat.recipients === 0) throw new Error(c.list_id ? 'The audience list has no members' : 'Nobody in this audience can be emailed (no address, no consent, suppressed or at the frequency cap)');
      await afterMaterialise?.(tx, id); // W4-4: A/B tests assign variants and hold the remainder before anything can be sent
      const now = !at || at.getTime() <= Date.now();
      await tx.execute(sql`update message_campaign set status = ${now ? 'sending' : 'scheduled'}, scheduled_at = ${(at ?? new Date()).toISOString()}, updated_at = now() where id = ${id}`);
      return { status: now ? 'sending' : 'scheduled', ...mat };
    });
  }

  async cancel(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update message_campaign set status = 'cancelled', updated_at = now() where id = ${id} and tenant_id = ${ctx.tenantId} and status in ('scheduled', 'sending')`);
      await tx.execute(sql`delete from campaign_delivery where campaign_id = ${id} and status = 'queued' and tenant_id = ${ctx.tenantId}`);
    });
  }

  /**
   * Creates one delivery per recipient. List members come straight from the list; segment and event audiences go through the
   * marketing module's resolver (consent, suppression, duplicates, frequency cap); a resend takes the parent's non-openers.
   * Suppressed and topic-unsubscribed addresses are recorded as such, never sent.
   */
  private async materialize(tx: Tx, c: CampaignRow): Promise<{ recipients: number; suppressed: number }> {
    const suppressedIf = (email: ReturnType<typeof sql>) => sql`case when exists (select 1 from email_suppression s where s.tenant_id = ${c.tenant_id} and s.email = ${email})
      or (${c.topic_id}::uuid is not null and exists (select 1 from topic_unsubscribe u where u.topic_id = ${c.topic_id} and u.email = ${email})) then 'suppressed' else 'queued' end`;
    if (c.parent_campaign_id && c.resend_kind === 'non_openers') {
      await tx.execute(sql`insert into campaign_delivery (tenant_id, campaign_id, email, person_id, merge_data, status)
        select d.tenant_id, ${c.id}, d.email, d.person_id, d.merge_data, ${suppressedIf(sql`d.email`)} from campaign_delivery d
        where d.campaign_id = ${c.parent_campaign_id} and d.status in ('sent', 'delivered') and d.opened_at is null and d.clicked_at is null and d.unsubscribed_at is null
          and not exists (select 1 from campaign_delivery d2 join message_campaign c2 on c2.id = d2.campaign_id where c2.parent_campaign_id = ${c.parent_campaign_id} and c2.id <> ${c.id} and c2.status <> 'cancelled' and d2.email = d.email)
        on conflict (campaign_id, email) do nothing`);
    } else if (c.segment_id || c.event_audience) {
      if (!this.audienceResolver) throw badRequest('Segment and event audiences are not available in this deployment', [{ field: 'audience', message: 'no_resolver' }]);
      const people = await this.audienceResolver(tx, c.tenant_id, { segmentId: c.segment_id, eventAudience: c.event_audience });
      for (let i = 0; i < people.length; i += 500) {
        await tx.execute(sql`insert into campaign_delivery (tenant_id, campaign_id, email, person_id, status)
          select ${c.tenant_id}, ${c.id}, x.email, x."personId", ${suppressedIf(sql`x.email`)}
          from jsonb_to_recordset(${JSON.stringify(people.slice(i, i + 500))}::jsonb) as x(email text, "personId" uuid)
          on conflict (campaign_id, email) do nothing`);
      }
    } else {
      await tx.execute(
        sql`insert into campaign_delivery (tenant_id, campaign_id, email, person_id, merge_data, status)
            select m.tenant_id, ${c.id}, m.email, m.person_id, m.merge_data, ${suppressedIf(sql`m.email`)}
            from campaign_list_member m where m.list_id = ${c.list_id} on conflict (campaign_id, email) do nothing`,
      );
    }
    const r = await row<{ total: number; suppressed: number }>(tx, sql`select count(*)::int total, count(*) filter (where status = 'suppressed')::int suppressed from campaign_delivery where campaign_id = ${c.id}`);
    return { recipients: r!.total, suppressed: r!.suppressed };
  }

  async stats(ctx: RequestContext, id: string): Promise<CampaignStats> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<Record<keyof CampaignStats, number>>(
        tx,
        sql`select count(*)::int recipients,
              count(*) filter (where status = 'queued')::int queued,
              count(*) filter (where status in ('sent', 'delivered', 'bounced', 'complained'))::int sent,
              count(*) filter (where status = 'delivered')::int delivered,
              count(*) filter (where opened_at is not null)::int opened,
              count(*) filter (where clicked_at is not null)::int clicked,
              count(*) filter (where status = 'bounced')::int bounced,
              count(*) filter (where status = 'complained')::int complained,
              count(*) filter (where unsubscribed_at is not null)::int unsubscribed,
              count(*) filter (where status = 'suppressed')::int suppressed,
              count(*) filter (where status = 'failed')::int failed
            from campaign_delivery where campaign_id = ${id} and tenant_id = ${ctx.tenantId}`,
      );
      return r!;
    });
  }

  unsubscribeUrl(token: string): string {
    return `${this.publicBaseUrl}/api/v1/public/unsubscribe/${token}`;
  }

  /**
   * Throttled sending job (run every minute): promotes due scheduled campaigns, then sends up to
   * `throttle_per_minute` queued deliveries per sending campaign. Safe to run concurrently (row locks).
   */
  async sendTick(tenantId: string): Promise<{ sent: number; failed: number; completed: number }> {
    const ctx = systemContext(tenantId);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update message_campaign set status = 'sending' where tenant_id = ${tenantId} and status = 'scheduled' and scheduled_at <= now()`));
    const campaigns = await this.db.withTenantTx(ctx, (tx) => rows<CampaignRow>(tx, sql`select * from message_campaign where tenant_id = ${tenantId} and status = 'sending'`));
    let sent = 0;
    let failed = 0;
    let completed = 0;
    for (const c of campaigns) {
      const batch = await this.db.withTenantTx(ctx, (tx) =>
        rows<{ id: string; email: string; person_id: string | null; merge_data: Record<string, unknown>; variant_id: string | null }>(
          tx,
          sql`select id, email, person_id, merge_data, variant_id from campaign_delivery where campaign_id = ${c.id} and status = 'queued' and not held order by email limit ${c.throttle_per_minute} for update skip locked`,
        ),
      );
      for (const d of batch) {
        // A usage limit pauses the campaign: the rest stay queued and go out when the window opens again.
        if (this.usage && !(await this.usage.check({ tenantId, metric: 'email_sent', quantity: 1 })).allowed) break;
        if (await this.sendOne(ctx, c, d)) sent++;
        else failed++;
      }
      const left = await this.db.withTenantTx(ctx, async (tx) => (await row<{ n: number }>(tx, sql`select count(*)::int n from campaign_delivery where campaign_id = ${c.id} and status = 'queued'`))!.n);
      if (left === 0) {
        completed++;
        await this.db.withTenantTx(ctx, async (tx) => {
          await tx.execute(sql`update message_campaign set status = 'sent', sent_at = now() where id = ${c.id}`);
          await emitMailEvent(tx, tenantId, ctx.actor, 'campaign.sent', 'message_campaign', c.id, { name: c.name });
        });
      }
    }
    return { sent, failed, completed };
  }

  /**
   * Sends one email of a broadcast through the campaign pipeline (tracking links, unsubscribe, bounce handling), recording a delivery row
   * on the broadcast's hidden campaign. The broadcast does its own consent and cap checks first.
   */
  async sendForBroadcast(ctx: RequestContext, campaignId: string, to: { email: string; personId: string | null }): Promise<{ ok: boolean; deliveryId: string; status: string; error?: string }> {
    const c = await this.db.withTenantTx(ctx, (tx) => row<CampaignRow>(tx, sql`select * from message_campaign where id = ${campaignId} and tenant_id = ${ctx.tenantId}`));
    if (!c) throw new Error('Campaign not found');
    if (this.usage) {
      const gate = await this.usage.check({ tenantId: ctx.tenantId, metric: 'email_sent', quantity: 1 });
      if (!gate.allowed) return { ok: false, deliveryId: '', status: 'failed', error: `usage_limit:${gate.reason}` };
    }
    const ins = await this.db.withTenantTx(ctx, (tx) => row<{ id: string }>(tx, sql`insert into campaign_delivery (tenant_id, campaign_id, email, person_id) values (${ctx.tenantId}, ${campaignId}, ${normalizeEmail(to.email)}, ${to.personId})
      on conflict (campaign_id, email) do update set person_id = excluded.person_id returning id`));
    const ok = await this.sendOne(ctx, c, { id: ins!.id, email: normalizeEmail(to.email), person_id: to.personId, merge_data: {} });
    const after = await this.db.withTenantTx(ctx, (tx) => row<{ status: string; error: string | null }>(tx, sql`select status, error from campaign_delivery where id = ${ins!.id}`));
    return { ok: ok && after?.status !== 'suppressed', deliveryId: ins!.id, status: after?.status ?? 'failed', ...(after?.error ? { error: after.error } : {}) };
  }

  private async sendOne(ctx: RequestContext, c0: CampaignRow, d: { id: string; email: string; person_id: string | null; merge_data: Record<string, unknown>; variant_id?: string | null }): Promise<boolean> {
    let c = c0;
    try {
      if (d.variant_id) {
        const v = await this.db.withTenantTx(ctx, (tx) => row<{ subject: string; body_html: string; preheader: string | null; from_name: string | null }>(tx, sql`select subject, body_html, preheader, from_name from campaign_variant where id = ${d.variant_id}`));
        // A variant that leaves preheader or sender name empty keeps the campaign's own.
        if (v) c = { ...c0, subject: v.subject, body_html: v.body_html, preheader: v.preheader ?? c0.preheader, from_name: v.from_name ?? c0.from_name };
      }
      if (await this.db.withTenantTx(ctx, (tx) => this.senderBlocked(tx, c.from_email))) throw new Error('sender_domain_not_verified');
      // A suppression added after scheduling still wins.
      const blocked = await this.db.withTenantTx(ctx, async (tx) =>
        !!(await row(tx, sql`select 1 from email_suppression where tenant_id = ${ctx.tenantId} and email = ${d.email}`)) ||
        (c.topic_id ? !!(await row(tx, sql`select 1 from topic_unsubscribe where topic_id = ${c.topic_id} and email = ${d.email}`)) : false),
      );
      if (blocked) {
        await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update campaign_delivery set status = 'suppressed' where id = ${d.id}`));
        return true;
      }
      const mergeCtx = await this.mergeContext(ctx, d);
      const token = signUnsubscribe(this.secret, { t: ctx.tenantId, e: d.email, d: d.id, topic: c.topic_id });
      const unsubUrl = this.unsubscribeUrl(token); // API URL: List-Unsubscribe header and one-click POST
      const pageUrl = `${process.env.WEB_URL ?? 'http://localhost:3100'}/unsubscribe/${token}`; // human preference page
      const rendered = await this.renderFor(ctx, c, d, mergeCtx, pageUrl);
      const ws = this.policy ? await this.policy.forTenant(ctx.tenantId) : null;
      const out = await this.db.withTenantTx(ctx, (tx) => this.tracking.instrument(tx, { tenantId: ctx.tenantId, deliveryId: d.id }, rendered.html, { opens: ws?.trackOpens ?? true, clicks: ws?.trackClicks ?? true }));
      const res = await this.mailer.send({
        from: c.from_name ? { email: c.from_email, name: c.from_name } : c.from_email, to: d.email, replyTo: c.reply_to ?? ws?.replyTo ?? undefined,
        subject: renderMergeFields(c.subject, mergeCtx), html: out.html, text: rendered.text, messageId: `<${d.id}@campaigns.kasuwa>`,
        headers: { 'List-Unsubscribe': `<${unsubUrl}>, <mailto:unsubscribe@${c.from_email.split('@')[1]}?subject=unsubscribe>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', 'X-Kasuwa-Delivery': d.id, Precedence: 'bulk' },
      });
      await this.db.withTenantTx(ctx, async (tx) => {
        await tx.execute(sql`update campaign_delivery set status = 'sent', sent_at = now(), provider_message_id = ${res.messageId}, error = null where id = ${d.id}`);
        await tx.execute(sql`insert into delivery_ref (provider_message_id, tenant_id, delivery_id) values (${res.messageId}, ${ctx.tenantId}, ${d.id}) on conflict do nothing`);
      });
      // Segment and event campaigns count towards the workspace's weekly contact cap and monthly email budget, like a broadcast.
      if ((c.segment_id || c.event_audience) && d.person_id) {
        await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into marketing_send_log (tenant_id, person_id, channel, source, source_id) values (${ctx.tenantId}, ${d.person_id}, 'email', 'broadcast', ${c.id})`));
      }
      await this.usage?.record({ tenantId: ctx.tenantId, kind: 'email_sent', quantity: 1, meta: { campaignId: c.id } }).catch(() => undefined);
      return true;
    } catch (e) {
      await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update campaign_delivery set status = 'failed', error = ${(e as Error).message.slice(0, 300)} where id = ${d.id}`));
      return false;
    }
  }

  /**
   * One recipient's email: dynamic blocks decided, merge fields filled, preheader added, UTM tags put on web links, plus the plain-text
   * alternative. Click tracking is applied afterwards by the caller, so reports see the tagged URL. Shared with preview and test send.
   */
  async renderFor(ctx: RequestContext, c: Pick<CampaignRow, 'subject' | 'body_html' | 'name' | 'preheader' | 'plain_text' | 'utm'>, d: { person_id: string | null }, mergeCtx: Record<string, unknown>, unsubscribePageUrl: string, opts: { showAllBlocks?: boolean } = {}): Promise<{ html: string; text: string }> {
    let body = c.body_html;
    if (hasDynamicBlocks(body)) {
      const wantsSegments = rulesIn(body).some((r) => r.kind === 'segment');
      const segmentIds = new Set<string>();
      if (wantsSegments && d.person_id) {
        const m = await this.db.withTenantTx(ctx, (tx) => rows<{ segment_id: string }>(tx, sql`select segment_id from segment_member where record_id = ${d.person_id} and tenant_id = ${ctx.tenantId}`));
        for (const r of m) segmentIds.add(r.segment_id);
      }
      body = opts.showAllBlocks ? body.replace(/<!--\/?kasuwa:if[^>]*-->/g, '') : applyDynamicBlocks(body, { data: mergeCtx, segmentIds });
    }
    let html = renderMergeFields(body, { ...mergeCtx, unsubscribeUrl: unsubscribePageUrl }, { html: true });
    if (c.preheader?.trim()) html = withPreheader(html, renderMergeFields(c.preheader, mergeCtx));
    if (!html.includes(unsubscribePageUrl)) html += `<p style="font-size:12px;color:#666"><a href="${unsubscribePageUrl}">Unsubscribe</a></p>`;
    const utm = c.utm ? UtmSettings.safeParse(c.utm) : null;
    if (utm?.success) html = tagUtm(html, utm.data, c.name);
    let text = c.plain_text?.trim() ? renderMergeFields(c.plain_text, { ...mergeCtx, unsubscribeUrl: unsubscribePageUrl }) : htmlToText(html);
    if (!text.includes(unsubscribePageUrl)) text += `\n\nUnsubscribe: ${unsubscribePageUrl}`;
    return { html, text };
  }

  async mergeContext(ctx: RequestContext, d: { email: string; person_id: string | null; merge_data: Record<string, unknown> }): Promise<Record<string, unknown>> {
    const base: Record<string, unknown> = { email: d.email, ...d.merge_data };
    if (!d.person_id) return base;
    const p = await this.db.withTenantTx(ctx, (tx) =>
      row<{ name: unknown; job_title: string | null; city: string | null; company: string | null; custom: Record<string, unknown> | null }>(
        tx,
        sql`select p.name, p.job_title, p.city, p.custom, c.name as company from person p left join company c on c.id = p.company_id where p.id = ${d.person_id}`,
      ),
    );
    // Custom fields sit beside the standard ones (`{{person.tier}}`); the standard ones win on a clash.
    if (!p) return base;
    // `{{firstName}}` and `{{lastName}}` work for people as they do for list members; a list's own merge data wins.
    const nm = (p.name ?? {}) as { firstName?: string; lastName?: string };
    return { firstName: nm.firstName, lastName: nm.lastName, ...base, person: { ...(p.custom ?? {}), name: p.name, jobTitle: p.job_title, city: p.city }, company: { name: p.company } };
  }

  /**
   * Starts a follow-up draft for people who got a sent campaign and never opened or clicked it. The new campaign is an ordinary draft
   * (its own subject, schedule, tracking and A/B test). Needs open tracking: without it everyone looks like a non-opener.
   */
  async resendToNonOpeners(ctx: RequestContext, parentId: string, over: { subject?: string; name?: string } = {}): Promise<{ id: string; recipients: number }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const p = await row<CampaignRow>(tx, sql`select * from message_campaign where id = ${parentId} and tenant_id = ${ctx.tenantId}`);
      if (!p) throw notFound('Campaign not found');
      if (p.status !== 'sent') throw conflict('Only a campaign that has finished sending can be resent');
      const ws = this.policy ? await this.policy.getIn(tx, ctx.tenantId) : null;
      if (ws && !ws.trackOpens) throw conflict('Open tracking is switched off in Settings > Email > Sending settings, so non-openers cannot be told apart');
      const n = (await row<{ n: number }>(tx, sql`select count(*)::int n from campaign_delivery d where d.campaign_id = ${parentId} and d.status in ('sent', 'delivered') and d.opened_at is null and d.clicked_at is null and d.unsubscribed_at is null
        and not exists (select 1 from campaign_delivery d2 join message_campaign c2 on c2.id = d2.campaign_id where c2.parent_campaign_id = ${parentId} and c2.status <> 'cancelled' and d2.email = d.email)`))!.n;
      if (n === 0) throw conflict('Everyone who received this campaign has opened it, or has already been sent a resend');
      const made = await row<{ id: string }>(tx, sql`insert into message_campaign (tenant_id, name, subject, body_html, from_email, from_name, reply_to, topic_id, throttle_per_minute, preheader, plain_text, design, utm, parent_campaign_id, resend_kind, created_by)
        values (${ctx.tenantId}, ${over.name?.trim() || `${p.name} (resend)`}, ${over.subject?.trim() || p.subject}, ${p.body_html}, ${p.from_email}, ${p.from_name}, ${p.reply_to}, ${p.topic_id}, ${p.throttle_per_minute}, ${p.preheader}, ${p.plain_text},
          ${p.design ? JSON.stringify(p.design) : null}::jsonb, ${p.utm ? JSON.stringify(p.utm) : null}::jsonb, ${parentId}, 'non_openers', ${ctx.memberId ?? null}) returning id`);
      return { id: made!.id, recipients: n };
    });
  }

  /** What one recipient would see, for the designer's preview. With no contact given, a sample one (all dynamic blocks shown unless asked otherwise). */
  async preview(ctx: RequestContext, i: { subject?: string; bodyHtml?: string; design?: unknown; preheader?: string | null; plainText?: string | null; utm?: unknown; name?: string; personId?: string | null; showAllBlocks?: boolean }): Promise<{ subject: string; html: string; text: string; contact: string | null }> {
    const content = CampaignsService.buildContent(i);
    const person = i.personId ? await this.mergeContext(ctx, { email: 'preview@example.com', person_id: i.personId, merge_data: {} }) : null;
    const mergeCtx = person ?? { email: 'ngozi@example.com', firstName: 'Ngozi', lastName: 'Okonkwo', person: { name: { firstName: 'Ngozi', lastName: 'Okonkwo' }, jobTitle: 'Owner', city: 'Lagos' }, company: { name: 'Okonkwo Stores' } };
    const utm = CampaignsService.utmOf(i.utm);
    const page = `${process.env.WEB_URL ?? 'http://localhost:3100'}/unsubscribe/preview`;
    const out = await this.renderFor(ctx, { subject: i.subject ?? '', body_html: content.html, name: i.name ?? '', preheader: i.preheader ?? null, plain_text: i.plainText ?? null, utm: utm ?? null }, { person_id: i.personId ?? null }, mergeCtx, page, { showAllBlocks: i.showAllBlocks ?? !i.personId });
    return { subject: renderMergeFields(i.subject ?? '', mergeCtx), ...out, contact: i.personId ?? null };
  }

  /** Sends the draft to the signed-in member's own address only, with a sample contact's merge fields. Not tracked, not counted. */
  async testSend(ctx: RequestContext, i: { subject: string; bodyHtml?: string; design?: unknown; preheader?: string | null; plainText?: string | null; fromEmail?: string; fromName?: string; personId?: string | null }): Promise<{ to: string }> {
    const user = await this.db.withGlobalTx((tx) => row<{ email: string | null }>(tx, sql`select email from "user" where id = ${ctx.userId}`));
    if (!user?.email) throw badRequest('Your account has no email address', [{ field: 'email', message: 'no_email' }]);
    const ws = this.policy ? await this.policy.forTenant(ctx.tenantId) : null;
    const from = i.fromEmail ?? ws?.defaultFromEmail;
    if (!from) throw badRequest('Add a sender address, or set a default sender in Settings > Email > Sending settings.', [{ field: 'fromEmail', message: 'required' }]);
    if (await this.db.withTenantTx(ctx, (tx) => this.senderBlocked(tx, normalizeEmail(from)))) throw badRequest('The sender address is on a domain that is not verified yet. Verify it in Settings > Sending domains.', [{ field: 'fromEmail', message: 'sender_domain_not_verified' }]);
    const p = await this.preview(ctx, { ...i, showAllBlocks: true });
    await this.mailer.send({ from: i.fromName ? { email: normalizeEmail(from), name: i.fromName } : normalizeEmail(from), to: user.email, subject: `[Test] ${p.subject}`, html: p.html, text: p.text, headers: { 'X-Kasuwa-Test': '1' } });
    return { to: user.email };
  }

  // Feedback (bounce / complaint / delivered) -------------------------------
  /** Applies a normalised provider event. Permanent bounces and complaints suppress the address tenant-wide. */
  async applyFeedback(ev: Feedback): Promise<boolean> {
    const ref = await row<{ tenant_id: string; delivery_id: string }>(this.db.ownerDb, sql`select tenant_id, delivery_id from delivery_ref where provider_message_id = ${ev.providerMessageId} or delivery_id::text = ${ev.deliveryId ?? ''} limit 1`);
    if (!ref) return false;
    const ctx = systemContext(ref.tenant_id);
    await this.db.withTenantTx(ctx, async (tx) => {
      const d = await row<{ email: string }>(tx, sql`select email from campaign_delivery where id = ${ref.delivery_id}`);
      if (!d) return;
      if (ev.kind === 'delivered') {
        await tx.execute(sql`update campaign_delivery set status = 'delivered' where id = ${ref.delivery_id} and status = 'sent'`);
      } else if (ev.kind === 'bounce') {
        await tx.execute(sql`update campaign_delivery set status = 'bounced' where id = ${ref.delivery_id}`);
        if (ev.permanent !== false) await tx.execute(sql`insert into email_suppression (tenant_id, email, reason) values (${ref.tenant_id}, ${d.email}, 'bounce') on conflict do nothing`);
      } else {
        await tx.execute(sql`update campaign_delivery set status = 'complained' where id = ${ref.delivery_id}`);
        await tx.execute(sql`insert into email_suppression (tenant_id, email, reason) values (${ref.tenant_id}, ${d.email}, 'complaint') on conflict do nothing`);
      }
      await tx.execute(sql`insert into email_event (tenant_id, kind, delivery_id, detail) values (${ref.tenant_id}, ${ev.kind}, ${ref.delivery_id}, ${json({ permanent: ev.permanent ?? null })})`);
    });
    return true;
  }

  async listSuppressions(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) => rows<{ email: string; reason: string; created_at: string }>(tx, sql`select email, reason, created_at from email_suppression where tenant_id = ${ctx.tenantId} order by created_at desc`));
  }

  async removeSuppression(ctx: RequestContext, email: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from email_suppression where tenant_id = ${ctx.tenantId} and email = ${normalizeEmail(email)} and reason in ('unsubscribe', 'manual')`));
  }

  newId(): string {
    return randomUUID();
  }
}

export type Feedback = { kind: 'delivered' | 'bounce' | 'complaint'; providerMessageId: string; deliveryId?: string; permanent?: boolean };

/** SNS payloads from SES (Bounce / Complaint / Delivery notifications). */
export function parseSesFeedback(body: unknown): Feedback[] {
  const b = body as { Message?: string };
  const m = (typeof b.Message === 'string' ? JSON.parse(b.Message) : body) as { notificationType?: string; eventType?: string; mail?: { messageId?: string; headers?: { name: string; value: string }[] }; bounce?: { bounceType?: string } };
  const type = (m.notificationType ?? m.eventType ?? '').toLowerCase();
  const id = m.mail?.messageId;
  if (!id) return [];
  const deliveryId = m.mail?.headers?.find((h) => h.name.toLowerCase() === 'x-kasuwa-delivery')?.value;
  if (type === 'bounce') return [{ kind: 'bounce', providerMessageId: id, deliveryId, permanent: m.bounce?.bounceType === 'Permanent' }];
  if (type === 'complaint') return [{ kind: 'complaint', providerMessageId: id, deliveryId }];
  if (type === 'delivery') return [{ kind: 'delivered', providerMessageId: id, deliveryId }];
  return [];
}

export function parseResendFeedback(body: unknown): Feedback[] {
  const b = body as { type?: string; data?: { email_id?: string; bounce?: { type?: string } } };
  const id = b.data?.email_id;
  if (!id) return [];
  if (b.type === 'email.bounced') return [{ kind: 'bounce', providerMessageId: id, permanent: b.data?.bounce?.type !== 'Transient' }];
  if (b.type === 'email.complained') return [{ kind: 'complaint', providerMessageId: id }];
  if (b.type === 'email.delivered') return [{ kind: 'delivered', providerMessageId: id }];
  return [];
}

