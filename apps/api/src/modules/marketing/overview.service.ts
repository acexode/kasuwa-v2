import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { JourneyDefinition, type JourneyStep } from '@kasuwa/shared';
import { DbService, row, rows } from '../../core/db/db.service';
import { notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';

/** Exit reasons that mean the engine could not reach the person (as opposed to finishing or leaving on purpose). */
const STUCK_REASONS = ['no_phone', 'no_email', 'no_from_address', 'no_consent', 'dnd', 'suppressed', 'opted_out', 'channel_not_configured', 'missing_step', 'person_missing', 'update_field_misconfigured', 'consent_withdrawn', 'consent_expired', 'no_address'];

type JourneyListRow = { id: string; name: string; status: string; entry: { kind?: string; segmentId?: string; formId?: string; event?: string } | null; definition: unknown; goal: { kind?: string; event?: string; segmentId?: string } | null; updated_at: string };

/** Read models for the journeys and broadcasts screens: counts the generic records API cannot give. */
@Injectable()
export class MarketingOverviewService {
  constructor(private readonly db: DbService) {}

  // ---- journeys ---------------------------------------------------------------------------------------------
  async journeysOverview(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const js = await rows<JourneyListRow>(tx, sql`select id, name, status, entry, definition, goal, updated_at from journey where deleted_at is null order by updated_at desc`);
      const counts = await rows<{ journey_id: string; enrolled: number; active: number; goal: number }>(tx, sql`select journey_id, count(*)::int enrolled, count(*) filter (where status = 'active')::int active, count(*) filter (where status = 'goal_reached')::int goal from journey_enrolment group by journey_id`);
      const names = await rows<{ id: string; name: string; kind: string }>(tx, sql`select id, name, 'segment' kind from segment where deleted_at is null union all select id, name, 'form' from marketing_form where deleted_at is null`);
      const sends = await row<{ sent: number; failed: number }>(tx, sql`select count(*) filter (where status = 'sent')::int sent, count(*) filter (where status = 'failed')::int failed from journey_send where sent_at >= date_trunc('month', now())`);
      const stuck = await rows<{ reason: string; n: number }>(tx, sql`select exit_reason reason, count(*)::int n from journey_enrolment where status = 'exited' and exit_reason in (select jsonb_array_elements_text(${JSON.stringify(STUCK_REASONS)}::jsonb)) group by exit_reason order by n desc`);
      const month = await row<{ goal: number; enrolled: number }>(tx, sql`select count(*) filter (where status = 'goal_reached')::int goal, count(*)::int enrolled from journey_enrolment where entered_at >= date_trunc('month', now())`);
      const nameOf = (id: string | undefined) => names.find((n) => n.id === id)?.name ?? null;
      const data = js.map((j) => {
        const c = counts.find((x) => x.journey_id === j.id);
        const def = JourneyDefinition.safeParse(j.definition);
        const steps = def.success ? orderSteps(def.data.start, def.data.steps).map((s) => s.type) : [];
        const enrolled = c?.enrolled ?? 0;
        return {
          id: j.id, name: j.name, status: j.status, steps, entry: j.entry, entryName: nameOf(j.entry?.segmentId) ?? nameOf(j.entry?.formId), goal: j.goal,
          active: c?.active ?? 0, enrolled, goalReached: c?.goal ?? 0, conversion: enrolled ? Math.round(((c?.goal ?? 0) / enrolled) * 100) : null, updatedAt: j.updated_at,
        };
      });
      const live = data.filter((d) => d.status === 'active');
      return {
        journeys: data,
        totals: {
          inJourney: data.reduce((n, d) => n + d.active, 0), activeJourneys: live.length, goalReachedThisMonth: month?.goal ?? 0, enrolledThisMonth: month?.enrolled ?? 0,
          messagesSent: sends?.sent ?? 0, failedSends: sends?.failed ?? 0, stuck: stuck.reduce((n, s) => n + s.n, 0), stuckTopReason: stuck[0]?.reason ?? null,
        },
      };
    });
  }

  /** Per-step people counts for the live view: who reached the step, who waits there now, and how each send went. */
  async journeyLive(ctx: RequestContext, id: string, version?: number) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const j = await row<JourneyListRow & { version: number }>(tx, sql`select id, name, status, entry, definition, goal, updated_at, version from journey where id = ${id} and deleted_at is null`);
      if (!j) throw notFound('Journey not found');
      // `version` narrows the results to the people who entered on that version.
      const onVersion = version ? sql`and version = ${version}` : sql``;
      const sendsOnVersion = version ? sql`and enrolment_id in (select id from journey_enrolment where journey_id = ${id} and version = ${version})` : sql``;
      const enrol = await rows<{ status: string; current_step: string | null; history: { step: string; result: string }[] }>(tx, sql`select status, current_step, history from journey_enrolment where journey_id = ${id} ${onVersion} limit 50000`);
      const sends = await rows<{ step_id: string; channel: string; status: string; n: number }>(tx, sql`select step_id, channel, status, count(*)::int n from journey_send where journey_id = ${id} ${sendsOnVersion} group by step_id, channel, status`);
      const steps: Record<string, { reached: number; waiting: number; yes: number; no: number; sent: number; failed: number; delivered: number; read: number; opened: number; clicked: number }> = {};
      const at = (s: string) => (steps[s] ??= { reached: 0, waiting: 0, yes: 0, no: 0, sent: 0, failed: 0, delivered: 0, read: 0, opened: 0, clicked: 0 });
      for (const e of enrol) {
        const seen = new Set<string>();
        for (const h of e.history ?? []) {
          if (!seen.has(h.step)) { seen.add(h.step); at(h.step).reached++; }
          if (h.result === 'yes') at(h.step).yes++;
          if (h.result === 'no') at(h.step).no++;
        }
        if (e.status === 'active' && e.current_step) { at(e.current_step).waiting++; if (!seen.has(e.current_step)) at(e.current_step).reached++; }
      }
      for (const s of sends) { if (s.status === 'sent') at(s.step_id).sent += s.n; else at(s.step_id).failed += s.n; }
      // Engagement per step: email opens and clicks come from the tracking pixel (bots excluded); WhatsApp delivery and read come from
      // the receipt on the message sent to that person around the send time.
      const eng = await rows<{ step_id: string; opened: number; clicked: number; delivered: number; read: number }>(tx, sql`select js.step_id,
          count(distinct js.id) filter (where js.channel = 'email' and exists (select 1 from email_event ee where ee.delivery_id = js.id and ee.kind = 'open' and not ee.is_bot))::int opened,
          count(distinct js.id) filter (where exists (select 1 from email_event ee where ee.delivery_id = js.id and ee.kind = 'click' and not ee.is_bot))::int clicked,
          count(distinct js.id) filter (where js.channel = 'whatsapp' and exists (select 1 from chat_message m join conversation c on c.id = m.conversation_id where c.person_id = js.person_id and m.direction = 'OUT' and m.delivered_at is not null and m.created_at between js.sent_at - interval '2 minutes' and js.sent_at + interval '2 minutes'))::int delivered,
          count(distinct js.id) filter (where js.channel = 'whatsapp' and exists (select 1 from chat_message m join conversation c on c.id = m.conversation_id where c.person_id = js.person_id and m.direction = 'OUT' and m.read_at is not null and m.created_at between js.sent_at - interval '2 minutes' and js.sent_at + interval '2 minutes'))::int "read"
        from journey_send js where js.journey_id = ${id} and js.status = 'sent' ${version ? sql`and js.enrolment_id in (select id from journey_enrolment where journey_id = ${id} and version = ${version})` : sql``} group by js.step_id`);
      for (const x of eng) Object.assign(at(x.step_id), { opened: x.opened, clicked: x.clicked, delivered: x.delivered, read: x.read });
      const total = enrol.length;
      const exited = await rows<{ reason: string | null; n: number }>(tx, sql`select exit_reason reason, count(*)::int n from journey_enrolment where journey_id = ${id} and status = 'exited' ${onVersion} group by exit_reason`);
      const skipped = await row<{ n: number }>(tx, sql`select count(*)::int n from journey_enrolment where journey_id = ${id} and status = 'exited' and exit_reason in (select jsonb_array_elements_text(${JSON.stringify(STUCK_REASONS)}::jsonb)) and finished_at >= now() - interval '7 days' ${onVersion}`);
      const noNumber = exited.filter((x) => x.reason === 'no_phone' || x.reason === 'no_address').reduce((n, x) => n + x.n, 0);
      return {
        skippedWeek: skipped?.n ?? 0, skippedNoNumber: noNumber, enrolled: total, active: enrol.filter((e) => e.status === 'active').length, goalReached: enrol.filter((e) => e.status === 'goal_reached').length,
        steps, exits: exited, sends: sends.reduce((n, s) => (s.status === 'sent' ? n + s.n : n), 0),
        status: j.status, version: version ?? null, currentVersion: j.version,
      };
    });
  }

  // ---- broadcasts -------------------------------------------------------------------------------------------
  async broadcastsOverview(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const list = await rows<{
        id: string; name: string; channel: string; status: string; scheduled_at: string | null; completed_at: string | null; created_at: string; updated_at: string; estimate: { totalMinor?: string; currencyCode?: string; recipients?: number } | null;
        segment_id: string | null; segment_name: string | null; recipients: number; sent: number; skipped: number; failed: number; delivered: number; read: number; replied: number;
      }>(tx, sql`select b.id, b.name, b.channel, b.status, b.scheduled_at, b.completed_at, b.created_at, b.updated_at, b.estimate, b.segment_id, s.name as segment_name,
          count(d.id)::int recipients,
          count(d.id) filter (where d.status = 'sent')::int sent, count(d.id) filter (where d.status = 'skipped')::int skipped, count(d.id) filter (where d.status = 'failed')::int failed,
          count(d.id) filter (where m.delivered_at is not null or cd.status = 'delivered' or cd.opened_at is not null)::int delivered, count(d.id) filter (where m.read_at is not null or cd.opened_at is not null)::int "read",
          count(d.id) filter (where exists (select 1 from chat_message r where r.conversation_id = m.conversation_id and r.direction = 'IN' and r.created_at > d.sent_at)
            or (b.channel = 'email' and exists (select 1 from message_participant mp join message ms on ms.id = mp.message_id where mp.role = 'from' and mp.person_id = d.person_id and ms.sent_at > d.sent_at)))::int replied
        from broadcast b left join segment s on s.id = b.segment_id
        left join broadcast_delivery d on d.broadcast_id = b.id
        left join chat_message m on m.external_id = d.provider_message_id and m.direction = 'OUT' and m.tenant_id = b.tenant_id and b.channel <> 'email'
        left join campaign_delivery cd on b.channel = 'email' and cd.id::text = d.provider_message_id and cd.tenant_id = b.tenant_id
        where b.tenant_id = ${ctx.tenantId} group by b.id, s.name order by coalesce(b.scheduled_at, b.created_at) desc`);
      const t = await row<{ default_currency: string }>(tx, sql`select default_currency from tenant where id = ${ctx.tenantId}`);
      const data = list.map((b) => ({
        id: b.id, name: b.name, channel: b.channel, status: b.status, segmentId: b.segment_id, segmentName: b.segment_name, scheduledAt: b.scheduled_at, completedAt: b.completed_at, createdAt: b.created_at, updatedAt: b.updated_at,
        recipients: b.status === 'draft' || b.status === 'scheduled' ? (b.recipients || b.estimate?.recipients || 0) : b.recipients, sent: b.sent, skipped: b.skipped, failed: b.failed, delivered: b.delivered, read: b.read, replied: b.replied,
        costMinor: b.estimate?.totalMinor ?? null, currencyCode: b.estimate?.currencyCode ?? t?.default_currency ?? 'NGN',
      }));
      const tzRow = await row<{ tz: string | null }>(tx, sql`select default_timezone as tz from compliance_settings where tenant_id = ${ctx.tenantId}`).catch(() => null);
      const timeZone = tzRow?.tz ?? 'Africa/Lagos';
      // The local hour in which WhatsApp broadcast messages are read most (needs a handful of reads before it means anything).
      const hours = await rows<{ h: number; n: number }>(tx, sql`select extract(hour from m.read_at at time zone ${timeZone})::int h, count(*)::int n from broadcast_delivery d
        join broadcast b on b.id = d.broadcast_id and b.channel = 'whatsapp'
        join chat_message m on m.external_id = d.provider_message_id and m.direction = 'OUT' and m.tenant_id = d.tenant_id where m.read_at is not null and d.tenant_id = ${ctx.tenantId} group by 1 order by n desc, h limit 1`);
      const reads = await row<{ n: number }>(tx, sql`select count(*)::int n from broadcast_delivery d join chat_message m on m.external_id = d.provider_message_id and m.direction = 'OUT' and m.tenant_id = d.tenant_id where m.read_at is not null and d.tenant_id = ${ctx.tenantId}`);
      const month = new Date(); month.setUTCDate(1); month.setUTCHours(0, 0, 0, 0);
      const inMonth = data.filter((b) => b.status !== 'draft' && b.status !== 'cancelled' && new Date(b.scheduledAt ?? b.createdAt) >= month);
      const sentMonth = inMonth.filter((b) => b.sent > 0);
      const by = (ch: string) => sentMonth.filter((b) => b.channel === ch);
      const rate = (n: (b: (typeof data)[number]) => number, d: (b: (typeof data)[number]) => number, set = sentMonth) => {
        const den = set.reduce((a, b) => a + d(b), 0);
        return den ? Math.round((set.reduce((a, b) => a + n(b), 0) / den) * 1000) / 10 : null;
      };
      return {
        broadcasts: data,
        totals: {
          sent: sentMonth.reduce((n, b) => n + b.sent, 0), broadcasts: sentMonth.length,
          delivered: rate((b) => b.delivered, (b) => b.sent), deliveredWhatsapp: rate((b) => b.delivered, (b) => b.sent, by('whatsapp')), deliveredSms: rate((b) => b.delivered, (b) => b.sent, by('sms')),
          read: rate((b) => b.read, (b) => b.delivered), readWhatsapp: rate((b) => b.read, (b) => b.delivered, by('whatsapp')),
          bestReadHour: (reads?.n ?? 0) >= 5 ? (hours[0]?.h ?? null) : null, timeZone,
          spendMinor: String(inMonth.reduce((n, b) => n + Number(b.costMinor ?? 0), 0)), currencyCode: t?.default_currency ?? 'NGN',
        },
      };
    });
  }

  /** The funnel, cost, non-delivery reasons, opt-outs and latest replies of one broadcast. */
  async broadcastResults(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const b = await row<{ id: string; name: string; channel: string; status: string; scheduled_at: string | null; completed_at: string | null; template: { name?: string }; estimate: { totalMinor?: string; currencyCode?: string; breakdown?: { unitMinor: number; recipients: number }[] } | null; segment_name: string | null }>(
        tx, sql`select b.id, b.name, b.channel, b.status, b.scheduled_at, b.completed_at, b.template, b.estimate, s.name as segment_name from broadcast b left join segment s on s.id = b.segment_id where b.id = ${id} and b.tenant_id = ${ctx.tenantId}`);
      if (!b) throw notFound('Broadcast not found');
      const email = b.channel === 'email';
      const f = await row<Record<string, number>>(tx, sql`select count(d.id)::int recipients, count(d.id) filter (where d.status = 'sent')::int sent, count(d.id) filter (where d.status = 'failed')::int failed, count(d.id) filter (where d.status = 'skipped')::int skipped,
          count(d.id) filter (where m.delivered_at is not null or cd.status = 'delivered' or cd.opened_at is not null)::int delivered, count(d.id) filter (where m.read_at is not null or cd.opened_at is not null)::int "read",
          count(d.id) filter (where cd.clicked_at is not null)::int clicked,
          count(d.id) filter (where exists (select 1 from chat_message r where r.conversation_id = m.conversation_id and r.direction = 'IN' and r.created_at > d.sent_at)
            or (${email} and exists (select 1 from message_participant mp join message ms on ms.id = mp.message_id where mp.role = 'from' and mp.person_id = d.person_id and ms.sent_at > d.sent_at)))::int replied
        from broadcast_delivery d left join chat_message m on m.external_id = d.provider_message_id and m.direction = 'OUT' and m.tenant_id = d.tenant_id and not ${email}
          left join campaign_delivery cd on ${email} and cd.id::text = d.provider_message_id and cd.tenant_id = d.tenant_id where d.broadcast_id = ${id}`);
      const reasons = await rows<{ reason: string | null; status: string; n: number }>(tx, sql`select reason, status, count(*)::int n from broadcast_delivery where broadcast_id = ${id} and status in ('failed', 'skipped') group by reason, status order by n desc`);
      const optOut = await row<{ n: number }>(tx, sql`select count(*)::int n from marketing_optout o where o.tenant_id = ${ctx.tenantId} and o.channel = ${b.channel} and o.created_at >= ${b.scheduled_at ?? b.completed_at ?? new Date(0).toISOString()} and exists (select 1 from broadcast_delivery d where d.broadcast_id = ${id} and d.phone = o.phone)`);
      const replies = await rows<{ id: string; body: string | null; at: string; first: string | null; last: string | null; company: string | null }>(tx, sql`
        select distinct on (r.conversation_id) r.id, r.body, r.created_at as at, p.name->>'firstName' as first, p.name->>'lastName' as last, null::text as company
        from broadcast_delivery d join chat_message m on m.external_id = d.provider_message_id and m.direction = 'OUT' and m.tenant_id = d.tenant_id
        join chat_message r on r.conversation_id = m.conversation_id and r.direction = 'IN' and r.created_at > d.sent_at
        left join person p on p.id = d.person_id where d.broadcast_id = ${id} order by r.conversation_id, r.created_at desc limit 20`);
      const sent = f?.sent ?? 0;
      const unitMinor = b.estimate?.breakdown?.length ? b.estimate.breakdown.reduce((n, x) => n + x.unitMinor * x.recipients, 0) / Math.max(1, b.estimate.breakdown.reduce((n, x) => n + x.recipients, 0)) : null;
      const chargedMinor = unitMinor === null ? null : Math.round(unitMinor * (f?.delivered ?? 0));
      return {
        id: b.id, name: b.name, channel: b.channel, status: b.status, scheduledAt: b.scheduled_at, completedAt: b.completed_at, templateName: b.template?.name ?? null, segmentName: b.segment_name,
        funnel: { recipients: f?.recipients ?? 0, sent, delivered: f?.delivered ?? 0, read: f?.read ?? 0, clicked: f?.clicked ?? 0, replied: f?.replied ?? 0, optedOut: optOut?.n ?? 0, failed: f?.failed ?? 0, skipped: f?.skipped ?? 0 },
        cost: { chargedMinor: chargedMinor === null ? null : String(chargedMinor), unitMinor: unitMinor === null ? null : Math.round(unitMinor * 100) / 100, currencyCode: b.estimate?.currencyCode ?? 'NGN' },
        notDelivered: reasons, latestReplies: replies.map((r) => ({ id: r.id, body: r.body, at: r.at, name: [r.first, r.last].filter(Boolean).join(' ') || null })),
      };
    });
  }
}

/** Steps in the order a contact meets them (depth first from the start step, branches yes then no). */
function orderSteps(start: string | null, steps: JourneyStep[]): JourneyStep[] {
  const by = new Map(steps.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const out: JourneyStep[] = [];
  const visit = (id: string | null | undefined) => {
    if (!id || seen.has(id) || !by.has(id)) return;
    seen.add(id);
    const s = by.get(id)!;
    out.push(s);
    if (s.type === 'branch') { visit(s.yes); visit(s.no); } else { visit(s.next); visit(s.timeoutNext); }
  };
  visit(start ?? steps[0]?.id);
  for (const s of steps) visit(s.id);
  return out;
}
