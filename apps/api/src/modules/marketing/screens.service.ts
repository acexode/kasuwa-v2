import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest, notFound, parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { parseFields } from '../forms/form-validation';
import { FormSettings, SequenceStep } from '@kasuwa/shared';

const PERSON_NAME = sql`trim(coalesce(p.name->>'firstName', '') || ' ' || coalesce(p.name->>'lastName', ''))`;
const DAY = 86_400_000;

export const EventCostInput = z.object({
  label: z.string().trim().min(1).max(200),
  note: z.string().trim().max(500).nullable().optional(),
  amountMinor: z.string().regex(/^\d{1,15}$/),
  incurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const ReminderInput = z.object({
  title: z.string().trim().min(1).max(200),
  channel: z.enum(['whatsapp', 'sms', 'email']),
  audience: z.enum(['registered', 'confirmed', 'checked_in']).default('registered'),
  trigger: z.enum(['on_registration', 'scheduled']).default('scheduled'),
  sendAt: z.string().datetime().nullable().optional(),
  /** What goes out. Email: subject and text. WhatsApp: an approved template (or text inside a session). SMS: text. Blank text uses a default built from the title. */
  subject: z.string().trim().max(300).nullable().optional(),
  body: z.string().trim().max(1600).nullable().optional(),
  templateName: z.string().trim().max(120).nullable().optional(),
  templateLanguage: z.string().trim().max(10).optional(),
});

/**
 * Read models for the sequences, forms and events screens (W18-B). Every figure comes from rows the sending and
 * capture code already writes; where a figure cannot be known yet it is null, never invented.
 */
@Injectable()
export class MarketingScreensService {
  constructor(private readonly db: DbService) {}

  // ---- sequences ------------------------------------------------------------------------------------------
  async sequencesOverview(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const seqs = await rows<{ id: string; name: string; status: string; steps: unknown; owner: string | null; created_at: string }>(tx, sql`select id, name, status, steps, created_by->>'name' as owner, created_at from sequence where deleted_at is null order by created_at, id`);
      const per = await rows<{ sequence_id: string; enrolled: number; active: number; replied: number }>(tx, sql`select sequence_id, count(*)::int enrolled, count(*) filter (where status = 'active')::int active, count(*) filter (where status = 'replied')::int replied from sequence_enrolment group by sequence_id`);
      const meet = await rows<{ sequence_id: string; n: number }>(tx, sql`select en.sequence_id, count(distinct en.person_id)::int n from sequence_enrolment en
        where exists (select 1 from calendar_event_participant cp join calendar_event ce on ce.id = cp.event_id where cp.person_id = en.person_id and ce.created_at >= en.enrolled_at) group by en.sequence_id`);
      const due = await rows<{ sequence_id: string; n: number }>(tx, sql`select en.sequence_id, count(*)::int n from sequence_task t join sequence_enrolment en on en.id = t.enrolment_id
        where t.status = 'open' and t.due_at < date_trunc('day', now()) + interval '1 day' group by en.sequence_id`);
      const stat = await row<{ replied: number; total: number; prev_replied: number; prev_total: number; meetings: number; calls: number; manual: number; mine: number }>(tx, sql`select
          (select count(*) filter (where status = 'replied')::int from sequence_enrolment where enrolled_at >= now() - interval '30 days') replied,
          (select count(*)::int from sequence_enrolment where enrolled_at >= now() - interval '30 days') total,
          (select count(*) filter (where status = 'replied')::int from sequence_enrolment where enrolled_at >= now() - interval '60 days' and enrolled_at < now() - interval '30 days') prev_replied,
          (select count(*)::int from sequence_enrolment where enrolled_at >= now() - interval '60 days' and enrolled_at < now() - interval '30 days') prev_total,
          (select count(distinct en.person_id)::int from sequence_enrolment en where exists (select 1 from calendar_event_participant cp join calendar_event ce on ce.id = cp.event_id where cp.person_id = en.person_id and ce.created_at >= en.enrolled_at and ce.created_at >= now() - interval '30 days')) meetings,
          (select count(*) filter (where kind = 'call')::int from sequence_task where status = 'open' and due_at < date_trunc('day', now()) + interval '1 day') calls,
          (select count(*) filter (where kind = 'manual')::int from sequence_task where status = 'open' and due_at < date_trunc('day', now()) + interval '1 day') manual,
          (select count(*)::int from sequence_task where status = 'open' and assignee_member_id = ${ctx.memberId} and due_at < date_trunc('day', now()) + interval '1 day') mine`);
      const by = <T extends { sequence_id: string }>(l: T[]) => new Map(l.map((x) => [x.sequence_id, x]));
      const P = by(per), M = by(meet), D = by(due);
      const rate = stat!.total ? Math.round((stat!.replied / stat!.total) * 100) : null;
      const prev = stat!.prev_total ? Math.round((stat!.prev_replied / stat!.prev_total) * 100) : null;
      return {
        sequences: seqs.map((s) => {
          const p = P.get(s.id);
          const kinds = (Array.isArray(s.steps) ? (s.steps as { kind?: string }[]) : []).map((x) => x.kind ?? 'email');
          return { id: s.id, name: s.name, status: s.status, owner: s.owner ?? '', kinds, active: p?.active ?? 0, enrolled: p?.enrolled ?? 0, replyRate: p?.enrolled ? Math.round((p.replied / p.enrolled) * 100) : null, meetings: M.get(s.id)?.n ?? 0, dueToday: D.get(s.id)?.n ?? 0, createdAt: s.created_at };
        }),
        totals: {
          people: per.reduce((n, x) => n + x.active, 0), activeSequences: seqs.filter((s) => s.status === 'active').length,
          replyRate: rate, replyDelta: rate !== null && prev !== null ? rate - prev : null, meetings: stat!.meetings,
          dueToday: stat!.calls + stat!.manual, calls: stat!.calls, manual: stat!.manual, myDue: stat!.mine,
        },
      };
    });
  }

  async sequenceDetail(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const s = await row<{ id: string; name: string; status: string; steps: unknown; settings: unknown; owner: string | null }>(tx, sql`select id, name, status, steps, settings, created_by->>'name' as owner from sequence where id = ${id} and deleted_at is null`);
      if (!s) throw notFound('Sequence not found');
      const steps = z.array(SequenceStep).catch([]).parse(s.steps ?? []);
      const tot = await row<{ enrolled: number; active: number; replied: number }>(tx, sql`select count(*)::int enrolled, count(*) filter (where status = 'active')::int active, count(*) filter (where status = 'replied')::int replied from sequence_enrolment where sequence_id = ${id}`);
      const sent = await rows<{ step_index: number; sent: number; opened: number; read: number }>(tx, sql`select l.step_index, count(*)::int sent,
          count(*) filter (where exists (select 1 from email_event ee where (ee.message_id = l.message_id or ee.delivery_id = l.id) and ee.kind = 'open' and not ee.is_bot))::int opened,
          count(*) filter (where exists (select 1 from chat_message m where m.external_id = l.provider_message_id and m.tenant_id = l.tenant_id and m.read_at is not null))::int "read"
        from sequence_send_log l join sequence_enrolment en on en.id = l.enrolment_id where en.sequence_id = ${id} group by l.step_index`);
      const replied = await rows<{ step_index: number; n: number }>(tx, sql`select step_index - 1 as step_index, count(*)::int n from sequence_enrolment where sequence_id = ${id} and status = 'replied' group by 1`);
      const tasks = await rows<{ step_index: number; created: number; done: number; due: number }>(tx, sql`select t.step_index, count(*)::int created, count(*) filter (where t.status = 'done')::int done,
          count(*) filter (where t.status = 'open' and t.due_at < date_trunc('day', now()) + interval '1 day')::int due
        from sequence_task t join sequence_enrolment en on en.id = t.enrolment_id where en.sequence_id = ${id} and t.step_index is not null group by t.step_index`);
      const S = new Map(sent.map((x) => [x.step_index, x])), R = new Map(replied.map((x) => [x.step_index, x.n])), T = new Map(tasks.map((x) => [x.step_index, x]));
      const people = await rows<{ id: string; person_id: string; name: string; company: string | null; status: string; step_index: number; stop_reason: string | null; enrolled_at: string; open_task: string | null; last_channel: string | null; last_opened: boolean; last_read: boolean }>(tx, sql`select en.id, en.person_id, ${PERSON_NAME} as name, c.name as company, en.status, en.step_index, en.stop_reason, en.enrolled_at,
          (select kind from sequence_task t where t.enrolment_id = en.id and t.status = 'open' order by t.due_at limit 1) as open_task,
          (select channel from sequence_send_log l where l.enrolment_id = en.id order by l.sent_at desc limit 1) as last_channel,
          exists (select 1 from sequence_send_log l join email_event ee on (ee.message_id = l.message_id or ee.delivery_id = l.id) and ee.kind = 'open' and not ee.is_bot where l.enrolment_id = en.id and l.step_index = en.step_index - 1) as last_opened,
          exists (select 1 from sequence_send_log l join chat_message m on m.external_id = l.provider_message_id and m.read_at is not null where l.enrolment_id = en.id and l.step_index = en.step_index - 1) as last_read
        from sequence_enrolment en join person p on p.id = en.person_id left join company c on c.id = p.company_id
        where en.sequence_id = ${id} order by (en.status = 'active') desc, en.enrolled_at desc limit 4`);
      let day = 0;
      return {
        sequence: { id: s.id, name: s.name, status: s.status, owner: s.owner ?? '', settings: s.settings ?? {}, steps: steps.map((st) => ({ ...st })) },
        totals: { enrolled: tot!.enrolled, active: tot!.active, replied: tot!.replied, replyRate: tot!.enrolled ? Math.round((tot!.replied / tot!.enrolled) * 100) : null },
        steps: steps.map((st, i) => {
          day += st.delayDays;
          const x = S.get(i), t = T.get(i);
          return { index: i, day, sent: x?.sent ?? 0, opened: x?.opened ?? 0, read: x?.read ?? 0, replied: R.get(i) ?? 0, created: t?.created ?? 0, done: t?.done ?? 0, due: t?.due ?? 0 };
        }),
        people: people.map((p) => ({ enrolmentId: p.id, personId: p.person_id, name: p.name, company: p.company, status: p.status, stepIndex: p.step_index, stopReason: p.stop_reason, days: Math.max(0, Math.floor((Date.now() - new Date(p.enrolled_at).getTime()) / DAY)), openTask: p.open_task, lastChannel: p.last_channel, opened: p.last_opened, read: p.last_read })),
      };
    });
  }

  // ---- forms ----------------------------------------------------------------------------------------------
  async formsOverview(ctx: RequestContext, daysIn?: number) {
    const days = Math.min(Math.max(daysIn ?? 30, 1), 365);
    return this.db.withTenantTx(ctx, async (tx) => {
      const forms = await rows<{ id: string; name: string; slug: string; status: string; fields: unknown; settings: unknown }>(tx, sql`select id, name, slug, status, fields, settings from marketing_form where deleted_at is null order by created_at, id`);
      const views = await rows<{ form_id: string; n: number; hosted: number; embed: number }>(tx, sql`select form_id, count(*)::int n, count(*) filter (where source = 'hosted')::int hosted, count(*) filter (where source = 'embed')::int embed from form_view where viewed_at >= now() - make_interval(days => ${days}) group by form_id`);
      const origins = await rows<{ form_id: string; origin: string }>(tx, sql`select distinct form_id, origin from form_view where source = 'embed' and origin is not null and viewed_at >= now() - make_interval(days => ${days})`);
      const subs = await rows<{ form_id: string; n: number; created: number }>(tx, sql`select form_id, count(*)::int n, count(*) filter (where outcome->>'created' = 'true')::int created from form_submission where created_at >= now() - make_interval(days => ${days}) group by form_id`);
      const prevSubs = await row<{ n: number }>(tx, sql`select count(*)::int n from form_submission where created_at >= now() - make_interval(days => ${days * 2}) and created_at < now() - make_interval(days => ${days})`);
      const journeys = await rows<{ form_id: string; name: string }>(tx, sql`select entry->>'formId' as form_id, name from journey where deleted_at is null and entry->>'kind' = 'form' and entry->>'formId' is not null order by created_at`);
      const events = await rows<{ id: string; name: string }>(tx, sql`select id, name from marketing_event where deleted_at is null`);
      const rule = await row<{ method: string }>(tx, sql`select method from lead_assignment_rule where is_active and deleted_at is null order by position, created_at limit 1`);
      const V = new Map(views.map((x) => [x.form_id, x])), S = new Map(subs.map((x) => [x.form_id, x]));
      const eventName = new Map(events.map((e) => [e.id, e.name]));
      const rowsOut = forms.map((f) => {
        const settings = FormSettings.safeParse(f.settings ?? {});
        const st = settings.success ? settings.data : FormSettings.parse({});
        const fields = (() => { try { return parseFields(f.fields); } catch { return []; } })();
        const v = V.get(f.id), s = S.get(f.id);
        const hosts = origins.filter((o) => o.form_id === f.id).map((o) => o.origin);
        const next: { kind: 'journey' | 'event' | 'assign'; name: string }[] = [...journeys.filter((j) => j.form_id === f.id).map((j) => ({ kind: 'journey' as const, name: j.name })), ...(st.eventId && eventName.get(st.eventId) ? [{ kind: 'event' as const, name: eventName.get(st.eventId)! }] : [])];
        if (!next.length && rule && f.status === 'published' && (st.audience ?? 'lead') !== 'contact' && st.purpose !== 'survey') next.push({ kind: 'assign', name: rule.method.toLowerCase().replace(/_/g, ' ') });
        return {
          id: f.id, name: f.name, slug: f.slug, status: f.status, type: st.eventId ? 'event' : (st.purpose ?? 'lead_capture'),
          views: v?.n ?? 0, submits: s?.n ?? 0, conversion: v?.n ? Math.round(((s?.n ?? 0) / v.n) * 1000) / 10 : null,
          hosted: (v?.hosted ?? 0) > 0, embedHosts: hosts, hasConsent: fields.some((x) => x.type === 'consent'), next,
        };
      });
      const totalSubs = subs.reduce((n, x) => n + x.n, 0), created = subs.reduce((n, x) => n + x.created, 0), totalViews = views.reduce((n, x) => n + x.n, 0);
      const best = rowsOut.filter((r) => r.conversion !== null).sort((a, b) => b.conversion! - a.conversion!)[0];
      const noConsent = rowsOut.filter((r) => !r.hasConsent && r.submits > 0).sort((a, b) => b.submits - a.submits);
      return {
        days, forms: rowsOut,
        totals: {
          submissions: totalSubs, submissionsDelta: prevSubs!.n ? Math.round(((totalSubs - prevSubs!.n) / prevSubs!.n) * 100) : null,
          newContacts: created, matched: totalSubs - created, viewToSubmit: totalViews ? Math.round((totalSubs / totalViews) * 1000) / 10 : null,
          best: best ? { name: best.name, conversion: best.conversion } : null,
          withoutConsent: noConsent.reduce((n, r) => n + r.submits, 0), withoutConsentForm: noConsent[0]?.name ?? null,
        },
      };
    });
  }

  async formSummary(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const f = await row<{ settings: unknown }>(tx, sql`select settings from marketing_form where id = ${id} and deleted_at is null`);
      if (!f) throw notFound('Form not found');
      const v = await row<{ n: number }>(tx, sql`select count(*)::int n from form_view where form_id = ${id}`);
      const s = await row<{ n: number }>(tx, sql`select count(*)::int n from form_submission where form_id = ${id}`);
      const j = await rows<{ id: string; name: string }>(tx, sql`select id, name from journey where deleted_at is null and entry->>'kind' = 'form' and entry->>'formId' = ${id}`);
      const st = FormSettings.safeParse(f.settings ?? {});
      const ev = st.success && st.data.eventId ? await row<{ name: string }>(tx, sql`select name from marketing_event where id = ${st.data.eventId} and deleted_at is null`) : null;
      const rule = await row<{ method: string }>(tx, sql`select method from lead_assignment_rule where is_active and deleted_at is null order by position, created_at limit 1`);
      return { views: v!.n, submissions: s!.n, conversion: v!.n ? Math.round((s!.n / v!.n) * 1000) / 10 : null, journeys: j, eventName: ev?.name ?? null, assignment: rule ? rule.method.toLowerCase().replace(/_/g, ' ') : null };
    });
  }

  // ---- events ---------------------------------------------------------------------------------------------
  async eventsOverview(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const evs = await rows<{ id: string; name: string; kind: string; status: string; starts_at: string | null; ends_at: string | null; location: string | null; join_url: string | null; capacity: number | null; registered: number; confirmed: number; attended: number; leads: number; reminders: number; next_reminder: string | null; currency: string | null; influenced: string | null }>(tx, sql`select e.id, e.name, e.kind, e.status, e.starts_at, e.ends_at, e.location, e.join_url, e.capacity,
          count(r.id) filter (where r.status not in ('cancelled', 'declined', 'waitlist'))::int registered,
          count(r.id) filter (where r.status in ('confirmed', 'attended'))::int confirmed,
          count(r.id) filter (where r.status = 'attended')::int attended,
          count(r.id) filter (where r.person_id is not null and exists (select 1 from person p where p.id = r.person_id and abs(extract(epoch from (p.created_at - r.created_at))) < 120))::int leads,
          (select count(*)::int from event_reminder er where er.event_id = e.id and er.status = 'scheduled') reminders,
          (select min(er.send_at) from event_reminder er where er.event_id = e.id and er.status = 'scheduled' and er.send_at > now()) next_reminder,
          (select o.amount->>'currencyCode' from opportunity o where o.deleted_at is null and o.amount is not null limit 1) currency,
          (select coalesce(sum((o.amount->>'amountMinor')::numeric), 0)::text from opportunity o where o.deleted_at is null and o.point_of_contact_id in (select r2.person_id from event_registration r2 where r2.event_id = e.id and r2.status = 'attended' and r2.person_id is not null)
             and o.created_at >= coalesce(e.starts_at, e.created_at) and o.created_at < coalesce(e.starts_at, e.created_at) + interval '30 days') influenced
        from marketing_event e left join event_registration r on r.event_id = e.id and r.deleted_at is null
        where e.deleted_at is null group by e.id order by coalesce(e.starts_at, e.created_at)`);
      const now = Date.now();
      const out = evs.map((e) => ({
        id: e.id, name: e.name, kind: e.kind, status: e.status, startsAt: e.starts_at, endsAt: e.ends_at, place: e.kind === 'online' ? e.join_url : e.location, capacity: e.capacity,
        registered: e.registered, confirmed: e.confirmed, attended: e.attended, newLeads: e.leads, reminders: e.reminders, nextReminderAt: e.next_reminder, influencedMinor: e.influenced ?? '0', currencyCode: e.currency,
        past: e.status === 'completed' || e.status === 'cancelled' || (e.ends_at ?? e.starts_at ? new Date((e.ends_at ?? e.starts_at)!).getTime() < now : false),
      }));
      return { upcoming: out.filter((e) => !e.past), past: out.filter((e) => e.past).reverse() };
    });
  }

  async eventDetail(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const e = await row<{ id: string; name: string; kind: string; status: string; starts_at: string | null; ends_at: string | null; location: string | null; join_url: string | null; capacity: number | null; host: string | null; closes: string | null; form_id: string | null }>(tx, sql`select id, name, kind, status, starts_at, ends_at, location, join_url, capacity, coalesce(host_name, created_by->>'name') as host, registration_closes_at as closes, form_id from marketing_event where id = ${id} and deleted_at is null`);
      if (!e) throw notFound('Event not found');
      const c = await row<{ registered: number; confirmed: number; waitlist: number; total: number }>(tx, sql`select count(*) filter (where status not in ('cancelled', 'declined', 'waitlist'))::int registered, count(*) filter (where status in ('confirmed', 'attended'))::int confirmed,
          count(*) filter (where status = 'waitlist')::int waitlist, count(*)::int total from event_registration where event_id = ${id} and deleted_at is null`);
      const pipe = await row<{ minor: string; accounts: number; currency: string | null }>(tx, sql`select coalesce(sum((o.amount->>'amountMinor')::numeric), 0)::text minor, count(distinct o.company_id)::int accounts, max(o.amount->>'currencyCode') currency
        from opportunity o where o.deleted_at is null and o.stage not in ('WON', 'LOST') and o.company_id in (select p.company_id from event_registration r join person p on p.id = r.person_id where r.event_id = ${id} and r.deleted_at is null and p.company_id is not null)`);
      const reminders = await rows(tx, sql`select id, title, channel, audience, trigger, send_at as "sendAt", sent_count as "sentCount", read_count as "readCount", skipped_count as "skippedCount", status, subject, body, template_name as "templateName" from event_reminder where event_id = ${id} order by position, created_at`);
      const sources = await rows<{ label: string; n: number }>(tx, sql`select coalesce(nullif(source, ''), 'Direct') as label, count(*)::int n from event_registration where event_id = ${id} and deleted_at is null group by 1 order by n desc`);
      return {
        event: { id: e.id, name: e.name, kind: e.kind, status: e.status, startsAt: e.starts_at, endsAt: e.ends_at, place: e.kind === 'online' ? e.join_url : e.location, capacity: e.capacity, host: e.host, closesAt: e.closes, formId: e.form_id },
        totals: { registered: c!.registered, confirmed: c!.confirmed, waitlist: c!.waitlist, total: c!.total, pipelineMinor: pipe!.minor, pipelineAccounts: pipe!.accounts, currencyCode: pipe!.currency },
        reminders, sources,
      };
    });
  }

  /** Attendee table: filters run in SQL so the page stays fast with thousands of registrants. */
  async attendees(ctx: RequestContext, eventId: string, q: { search?: string; status?: string; openDeal?: string }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from marketing_event where id = ${eventId} and deleted_at is null`))) throw notFound('Event not found');
      const search = q.search?.trim() ? `%${q.search.trim().replace(/[%_]/g, '')}%` : null;
      return rows(tx, sql`select * from (select r.created_at as "registeredAt", r.id, r.person_id as "personId", coalesce(nullif(${PERSON_NAME}, ''), r.full_name, r.email) as name, p.job_title as "jobTitle", c.name as company, r.channel, r.status, r.email,
          ls.score as "leadScore",
          (select jsonb_build_object('name', o.name, 'stage', o.stage, 'amount', o.amount) from opportunity o where o.deleted_at is null and o.stage not in ('WON', 'LOST') and (o.point_of_contact_id = r.person_id or (p.company_id is not null and o.company_id = p.company_id)) order by (o.amount->>'amountMinor')::numeric desc nulls last limit 1) as deal
        from event_registration r left join person p on p.id = r.person_id left join company c on c.id = p.company_id left join lead_score ls on ls.person_id = r.person_id
        where r.event_id = ${eventId} and r.deleted_at is null and r.status <> 'waitlist') x
        where (${search}::text is null or x.name ilike ${search} or x.company ilike ${search} or x.email ilike ${search})
          and (${q.status ?? null}::text is null or x.status = ${q.status ?? null})
          and (${q.openDeal ?? null}::text is null or (${q.openDeal ?? null} = 'yes' and x.deal is not null) or (${q.openDeal ?? null} = 'no' and x.deal is null))
        order by x."registeredAt" desc, x.name limit 500`);
    });
  }

  async addReminder(ctx: RequestContext, eventId: string, input: z.infer<typeof ReminderInput>) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from marketing_event where id = ${eventId} and deleted_at is null`))) throw notFound('Event not found');
      if (input.trigger === 'scheduled' && !input.sendAt) throw badRequest('Pick when it sends', [{ field: 'sendAt', message: 'Required' }]);
      const pos = await row<{ n: number }>(tx, sql`select coalesce(max(position), -1) + 1 as n from event_reminder where event_id = ${eventId}`);
      const r = await row<{ id: string }>(tx, sql`insert into event_reminder (tenant_id, event_id, title, channel, audience, trigger, send_at, position, subject, body, template_name, template_language) values (${ctx.tenantId}, ${eventId}, ${input.title}, ${input.channel}, ${input.audience}, ${input.trigger}, ${input.trigger === 'scheduled' ? input.sendAt! : null}, ${pos!.n}, ${input.subject ?? null}, ${input.body ?? null}, ${input.templateName ?? null}, ${input.templateLanguage ?? 'en'}) returning id`);
      return { id: r!.id };
    });
  }

  async deleteReminder(ctx: RequestContext, reminderId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from event_reminder where id = ${reminderId}`);
      if (!r.rowCount) throw notFound('Reminder not found');
    });
  }

  // ---- event costs --------------------------------------------------------------------------------------------
  /** Cost lines for an event (venue, catering, ads...). They live in `marketing_cost`, so Attribution and Campaign influence count them as the event's spend. */
  async eventCosts(ctx: RequestContext, eventId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from marketing_event where id = ${eventId} and deleted_at is null`))) throw notFound('Event not found');
      const lines = await rows<{ id: string; label: string; note: string | null; amountMinor: string; currency: string; incurredOn: string }>(tx, sql`select id, label, note, amount_minor::text as "amountMinor", currency, incurred_on::text as "incurredOn" from marketing_cost where tenant_id = ${ctx.tenantId} and ref_type = 'event' and ref_id = ${eventId} order by created_at`);
      const cur = (await row<{ default_currency: string }>(tx, sql`select default_currency from tenant where id = ${ctx.tenantId}`))!.default_currency;
      const totalMinor = lines.filter((l) => l.currency === cur).reduce((n, l) => n + BigInt(l.amountMinor), 0n);
      return { lines, totalMinor: String(totalMinor), currencyCode: cur };
    });
  }

  async addEventCost(ctx: RequestContext, eventId: string, body: unknown) {
    const b = parse(EventCostInput, body);
    return this.db.withTenantTx(ctx, async (tx) => {
      const ev = await row<{ starts_at: string | null }>(tx, sql`select starts_at from marketing_event where id = ${eventId} and deleted_at is null`);
      if (!ev) throw notFound('Event not found');
      const cur = (await row<{ default_currency: string }>(tx, sql`select default_currency from tenant where id = ${ctx.tenantId}`))!.default_currency;
      // Dated on the event day by default, so the cost lands in the period the event's results are reported in.
      const on = b.incurredOn ?? (ev.starts_at ? ev.starts_at.slice(0, 10) : null);
      const r = await row<{ id: string }>(tx, sql`insert into marketing_cost (tenant_id, ref_type, ref_id, label, note, amount_minor, currency, incurred_on, created_by) values (${ctx.tenantId}, 'event', ${eventId}, ${b.label}, ${b.note ?? null}, ${b.amountMinor}, ${cur}, ${on ?? sql`current_date`}, ${ctx.memberId ?? null}) returning id`);
      return { id: r!.id };
    });
  }

  async deleteEventCost(ctx: RequestContext, eventId: string, costId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from marketing_cost where id = ${costId} and tenant_id = ${ctx.tenantId} and ref_type = 'event' and ref_id = ${eventId}`);
      if (!r.rowCount) throw notFound('Cost not found');
    });
  }
}
