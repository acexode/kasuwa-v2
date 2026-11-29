import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { SequenceSettings, SequenceStep, type SequenceSettings as Settings } from '@kasuwa/shared';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../core/events/events.types';
import { badRequest, conflict, notFound } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { ComposerService } from '../messaging/composer.service';
import { renderMergeFields } from '../messaging/merge-fields';
import { writeTimeline } from '../workflows/timeline';
import { CHANNEL_SEND_PORT, CONSENT_PORT, denyConsentFallback, unavailableChannelFallback, type ChannelSendPort, type ConsentPort } from '../marketing/ports';
import { SendGateService } from '../marketing/send-gate';
import { addMinutes, primaryEmail, primaryPhone, quietHoursEnd, sendWindowOpening } from '../marketing/util';

export const SequenceEnrolInput = z.object({
  personIds: z.array(z.string().uuid()).min(1).max(500),
  /** Connected mailbox used for email steps; required when the sequence has any. */
  accountId: z.string().uuid().optional(),
});

type SeqRow = { id: string; name: string; status: string; steps: unknown; settings: unknown };
type EnrolRow = { id: string; sequence_id: string; person_id: string; owner_member_id: string | null; account_id: string | null; step_index: number; status: string; enrolled_at: string };

const LEASE_MINUTES = 5;
const startOfNextUtcDay = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 5));

export const parseSteps = (raw: unknown): SequenceStep[] => z.array(SequenceStep).parse(raw ?? []);
export const parseSettings = (raw: unknown): Settings => SequenceSettings.parse(raw ?? {});

@Injectable()
export class SequencesService {
  constructor(
    private readonly db: DbService,
    private readonly composer: ComposerService,
    @Optional() @Inject(CONSENT_PORT) private readonly consentPort?: ConsentPort,
    @Optional() @Inject(CHANNEL_SEND_PORT) private readonly channelPort?: ChannelSendPort,
  ) {}

  private readonly gate = new SendGateService();

  private get consent(): ConsentPort { return this.consentPort ?? denyConsentFallback; }
  private get channels(): ChannelSendPort { return this.channelPort ?? unavailableChannelFallback; }

  async activate(ctx: RequestContext, id: string): Promise<{ status: string }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const s = await row<SeqRow>(tx, sql`select * from sequence where id = ${id} and deleted_at is null for update`);
      if (!s) throw notFound('Sequence not found');
      const steps = SequenceStep.array().safeParse(s.steps ?? []);
      const settings = SequenceSettings.safeParse(s.settings ?? {});
      const errors: string[] = [];
      if (!steps.success) errors.push(...steps.error.issues.map((i) => `steps.${i.path.join('.')}: ${i.message}`));
      else if (!steps.data.length) errors.push('The sequence has no steps');
      else {
        steps.data.forEach((st, i) => {
          if ((st.kind === 'email') && !st.subject) errors.push(`Step ${i + 1}: an email needs a subject`);
          if ((st.kind === 'email' || st.kind === 'sms') && !st.body) errors.push(`Step ${i + 1}: add message text`);
          if (st.kind === 'whatsapp' && !st.body && !st.template) errors.push(`Step ${i + 1}: add a template or text`);
          if ((st.kind === 'call_task' || st.kind === 'manual_task') && !st.title) errors.push(`Step ${i + 1}: a task needs a title`);
        });
      }
      if (!settings.success) errors.push(...settings.error.issues.map((i) => `settings.${i.path.join('.')}: ${i.message}`));
      if (errors.length) throw badRequest('The sequence is not valid', errors.map((message) => ({ field: 'steps', message })));
      await tx.execute(sql`update sequence set status = 'active', updated_at = now() where id = ${id}`);
      return { status: 'active' };
    });
  }

  /** Pausing stops the clock: no step runs until the sequence is activated again. People stay enrolled. */
  async pause(ctx: RequestContext, id: string): Promise<{ status: string }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const s = await row<{ status: string }>(tx, sql`select status from sequence where id = ${id} and deleted_at is null for update`);
      if (!s) throw notFound('Sequence not found');
      if (s.status !== 'active') throw conflict('Only an active sequence can be paused');
      await tx.execute(sql`update sequence set status = 'paused', updated_at = now() where id = ${id}`);
      return { status: 'paused' };
    });
  }

  /** Enrols people owned by the caller. Returns per-person outcomes so the UI can explain skips. */
  async enrol(ctx: RequestContext, sequenceId: string, input: z.infer<typeof SequenceEnrolInput>) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const s = await row<SeqRow>(tx, sql`select * from sequence where id = ${sequenceId} and deleted_at is null`);
      if (!s) throw notFound('Sequence not found');
      if (s.status !== 'active') throw conflict('The sequence is not active');
      const steps = parseSteps(s.steps);
      if (steps.some((x) => x.kind === 'email') && !input.accountId) throw badRequest('Pick the mailbox that sends the emails', [{ field: 'accountId', message: 'Required' }]);
      const first = steps[0]!;
      const out: { personId: string; result: 'enrolled' | 'already_enrolled' | 'not_found' }[] = [];
      for (const personId of input.personIds) {
        if (!(await row(tx, sql`select 1 from person where id = ${personId} and deleted_at is null`))) { out.push({ personId, result: 'not_found' }); continue; }
        const r = await tx.execute(sql`insert into sequence_enrolment (tenant_id, sequence_id, person_id, owner_member_id, account_id, next_due_at)
          values (${ctx.tenantId}, ${sequenceId}, ${personId}, ${ctx.memberId}, ${input.accountId ?? null}, ${addMinutes(new Date(), first.delayDays * 1440).toISOString()}) on conflict do nothing`);
        out.push({ personId, result: r.rowCount ? 'enrolled' : 'already_enrolled' });
      }
      return out;
    });
  }

  async stopEnrolment(ctx: RequestContext, id: string, reason = 'manual'): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`update sequence_enrolment set status = 'stopped', stop_reason = ${reason}, finished_at = now(), next_due_at = null where id = ${id} and status = 'active'`);
      if (!r.rowCount) throw notFound('Active enrolment not found');
    });
  }

  // ---- reply detection ----------------------------------------------------------------------------------------
  /** An inbound email from a person stops their active cadences (idempotent by nature). */
  @OnKasuwaEvent('email.received')
  async onEmailReceived(event: KasuwaEvent): Promise<void> {
    const personIds = (event.payload.personIds as string[] | undefined) ?? [];
    if (!personIds.length) return;
    const ctx = systemContext(event.tenantId);
    await this.db.withTenantTx(ctx, async (tx) => {
      const hit = await rows<{ id: string; person_id: string; sequence_id: string }>(tx, sql`update sequence_enrolment set status = 'replied', stop_reason = 'reply', finished_at = now(), next_due_at = null
        where status = 'active' and person_id in (select jsonb_array_elements_text(${JSON.stringify(personIds)}::jsonb)::uuid)
        and sequence_id in (select id from sequence where coalesce((settings->>'stopOnReply')::boolean, true)) returning id, person_id, sequence_id`);
      for (const h of hit) await writeTimeline(tx, ctx, { name: 'sequence.replied', targetObject: 'person', targetId: h.person_id, properties: { sequenceId: h.sequence_id, messageId: event.recordId } });
    });
  }

  // ---- runtime -------------------------------------------------------------------------------------------------
  /** Cron (every minute). Returns how many steps ran. Throttle, quiet hours and mailbox limits defer rather than skip. */
  async tick(tenantId: string): Promise<{ ran: number; deferred: number }> {
    const sys = systemContext(tenantId);
    const sequences = await this.db.withTenantTx(sys, (tx) => rows<SeqRow>(tx, sql`select id, name, status, steps, settings from sequence where status = 'active' and deleted_at is null`));
    let ran = 0;
    let deferred = 0;
    for (const seq of sequences) {
      const settings = parseSettings(seq.settings);
      const due = await this.db.withTenantTx(sys, (tx) => rows<EnrolRow>(tx, sql`
        with picked as materialized (select id from sequence_enrolment where sequence_id = ${seq.id} and status = 'active' and next_due_at <= now() order by next_due_at limit ${settings.throttlePerMinute} for update skip locked)
        update sequence_enrolment set next_due_at = now() + make_interval(mins => ${LEASE_MINUTES}) where id in (select id from picked)
        returning id, sequence_id, person_id, owner_member_id, account_id, step_index, status, enrolled_at`));
      for (const e of due) {
        try {
          const r = await this.runStep(tenantId, seq, settings, e);
          if (r === 'ran') ran++; else deferred++;
        } catch (err) {
          deferred++;
          await this.db.withTenantTx(sys, (tx) => tx.execute(sql`update sequence_enrolment set next_due_at = now() + interval '1 hour' where id = ${e.id} and status = 'active'`)).catch(() => undefined);
          void err;
        }
      }
    }
    return { ran, deferred };
  }

  private async defer(tenantId: string, id: string, until: Date): Promise<'deferred'> {
    await this.db.withTenantTx(systemContext(tenantId), (tx) => tx.execute(sql`update sequence_enrolment set next_due_at = ${until.toISOString()} where id = ${id} and status = 'active'`));
    return 'deferred';
  }

  private async stop(tenantId: string, id: string, status: 'stopped' | 'completed', reason: string): Promise<'ran'> {
    await this.db.withTenantTx(systemContext(tenantId), (tx) => tx.execute(sql`update sequence_enrolment set status = ${status}, stop_reason = ${reason}, finished_at = now(), next_due_at = null where id = ${id}`));
    return 'ran';
  }

  private async advanceTo(tx: Tx, e: EnrolRow, steps: SequenceStep[]): Promise<void> {
    const next = e.step_index + 1;
    if (next >= steps.length) {
      await tx.execute(sql`update sequence_enrolment set status = 'completed', step_index = ${next}, finished_at = now(), next_due_at = null where id = ${e.id}`);
    } else {
      await tx.execute(sql`update sequence_enrolment set step_index = ${next}, next_due_at = ${addMinutes(new Date(), steps[next]!.delayDays * 1440).toISOString()} where id = ${e.id}`);
    }
  }

  private async runStep(tenantId: string, seq: SeqRow, settings: Settings, e: EnrolRow): Promise<'ran' | 'deferred'> {
    const sys = systemContext(tenantId);
    const steps = parseSteps(seq.steps);
    const step = steps[e.step_index];
    if (!step) return this.stop(tenantId, e.id, 'completed', 'no_more_steps');
    const now = new Date();

    const person = await this.db.withTenantTx(sys, (tx) => row<{ id: string; name: { firstName?: string; lastName?: string }; emails: Record<string, unknown> | null; phones: Record<string, unknown> | null; job_title: string | null; city: string | null; company: string | null }>(
      tx, sql`select p.id, p.name, p.emails, p.phones, p.job_title, p.city, c.name as company from person p left join company c on c.id = p.company_id where p.id = ${e.person_id} and p.deleted_at is null`));
    if (!person) return this.stop(tenantId, e.id, 'stopped', 'person_missing');

    if (settings.stopOnDealClosed && await this.db.withTenantTx(sys, (tx) => row(tx, sql`select 1 from opportunity where deleted_at is null and point_of_contact_id = ${person.id} and stage in ('WON', 'LOST') and updated_at >= ${e.enrolled_at}`))) return this.stop(tenantId, e.id, 'stopped', 'deal_closed');
    if (settings.stopOnMeeting && await this.db.withTenantTx(sys, (tx) => row(tx, sql`select 1 from calendar_event_participant cp join calendar_event ce on ce.id = cp.event_id where cp.person_id = ${person.id} and ce.created_at >= ${e.enrolled_at}`))) return this.stop(tenantId, e.id, 'stopped', 'meeting_booked');

    const isMessage = step.kind === 'email' || step.kind === 'whatsapp' || step.kind === 'sms';
    if (isMessage) {
      const quiet = quietHoursEnd(now, settings.quietHours);
      if (quiet) return this.defer(tenantId, e.id, quiet);
      const opens = sendWindowOpening(now, settings.sendWindow);
      if (opens) return this.defer(tenantId, e.id, opens);
      const d = await this.db.withTenantTx(sys, (tx) => this.consent.canContact(tx, tenantId, { personId: person.id, channel: step.kind as 'email' | 'whatsapp' | 'sms', purpose: 'sales', at: now }));
      if (!d.allowed) {
        if (d.reason === 'quiet_hours' && d.retryAt) return this.defer(tenantId, e.id, d.retryAt);
        if (d.reason === 'dnd') return this.stop(tenantId, e.id, 'stopped', 'dnd');
        // One-to-one sales email does not need an opt-in, so an unconfigured consent service does not block it.
        // WhatsApp and SMS always need an affirmative decision.
        if (!(step.kind === 'email' && d.reason === 'not_configured')) return this.stop(tenantId, e.id, 'stopped', d.reason ?? 'no_consent');
      }
      // The weekly marketing cap counts sequence messages too; a person at the cap waits for the next free slot.
      const cap = await this.db.withTenantTx(sys, (tx) => this.gate.capCheck(tx, tenantId, person.id, { allowed: true }, true, now));
      if (!cap.allowed && cap.retryAt) return this.defer(tenantId, e.id, cap.retryAt);
    }

    const ownerCtx: RequestContext = { ...sys, memberId: e.owner_member_id };
    const mergeContext = { person: { name: person.name, jobTitle: person.job_title, city: person.city }, company: { name: person.company } };

    let messageId: string | null = null;
    let providerMessageId: string | null = null;
    if (step.kind === 'email') {
      const email = primaryEmail(person.emails);
      if (!email) return this.stop(tenantId, e.id, 'stopped', 'no_email');
      if (!e.account_id) return this.stop(tenantId, e.id, 'stopped', 'no_mailbox');
      const sent = await this.db.withTenantTx(sys, async (tx) => (await row<{ n: number }>(tx, sql`select count(*)::int n from sequence_send_log where tenant_id = ${tenantId} and account_id = ${e.account_id} and channel = 'email' and sent_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'`))!.n);
      if (sent >= settings.dailyLimitPerMailbox) return this.defer(tenantId, e.id, startOfNextUtcDay(now));
      if (await this.db.withTenantTx(sys, (tx) => row(tx, sql`select 1 from email_suppression where tenant_id = ${tenantId} and email = ${email}`))) return this.stop(tenantId, e.id, 'stopped', 'suppressed');
      const body = renderMergeFields(step.body ?? '', mergeContext, { html: true }).replace(/\n/g, '<br>');
      const sentOut = await this.composer.send(ownerCtx, { accountId: e.account_id, to: [email], subject: renderMergeFields(step.subject ?? '', mergeContext), html: `<div>${body}</div>`, trackOpens: true, trackClicks: true, links: [{ object: 'person', recordId: person.id }] });
      messageId = sentOut.messageId ?? null;
    } else if (step.kind === 'whatsapp' || step.kind === 'sms') {
      const phone = primaryPhone(person.phones);
      if (!phone) return this.stop(tenantId, e.id, 'stopped', 'no_phone');
      if (await this.db.withTenantTx(sys, (tx) => row(tx, sql`select 1 from marketing_optout where tenant_id = ${tenantId} and channel = ${step.kind} and phone = ${phone}`))) return this.stop(tenantId, e.id, 'stopped', 'opted_out');
      if (!this.channels.configured) return this.stop(tenantId, e.id, 'stopped', 'channel_not_configured');
      const out = await this.channels.send(tenantId, {
        channel: step.kind, to: phone, personId: person.id,
        ...(step.template ? { template: { ...step.template, params: step.template.params?.map((p) => renderMergeFields(p, mergeContext)) } } : { text: renderMergeFields(step.body ?? '', mergeContext) }),
      });
      providerMessageId = out.messageId ?? null;
    }

    await this.db.withTenantTx(sys, async (tx) => {
      if (step.kind === 'call_task' || step.kind === 'manual_task') {
        await tx.execute(sql`insert into sequence_task (tenant_id, enrolment_id, person_id, assignee_member_id, kind, title, step_index) values (${tenantId}, ${e.id}, ${person.id}, ${e.owner_member_id}, ${step.kind === 'call_task' ? 'call' : 'manual'}, ${renderMergeFields(step.title ?? '', mergeContext)}, ${e.step_index})`);
      } else {
        await tx.execute(sql`insert into sequence_send_log (tenant_id, enrolment_id, person_id, account_id, channel, step_index, message_id, provider_message_id) values (${tenantId}, ${e.id}, ${person.id}, ${e.account_id}, ${step.kind}, ${e.step_index}, ${messageId}, ${providerMessageId})`);
      }
      if (isMessage) await this.gate.record(tx, tenantId, { personId: person.id, channel: step.kind as 'email' | 'whatsapp' | 'sms', source: 'sequence', sourceId: seq.id });
      await writeTimeline(tx, sys, { name: 'sequence.step', targetObject: 'person', targetId: person.id, properties: { sequenceId: seq.id, sequence: seq.name, step: e.step_index + 1, kind: step.kind } });
      await this.advanceTo(tx, e, steps);
    });
    return 'ran';
  }

  // ---- reads / tasks -------------------------------------------------------------------------------------------
  async enrolments(ctx: RequestContext, sequenceId: string, status?: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from sequence where id = ${sequenceId} and deleted_at is null`))) throw notFound('Sequence not found');
      return rows(tx, sql`select id, person_id as "personId", status, step_index as "stepIndex", next_due_at as "nextDueAt", stop_reason as "stopReason", enrolled_at as "enrolledAt", finished_at as "finishedAt"
        from sequence_enrolment where sequence_id = ${sequenceId} ${status ? sql`and status = ${status}` : sql``} order by enrolled_at desc limit 500`);
    });
  }

  async stats(ctx: RequestContext, sequenceId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from sequence where id = ${sequenceId} and deleted_at is null`))) throw notFound('Sequence not found');
      return (await row<Record<string, number>>(tx, sql`select count(*)::int enrolled, count(*) filter (where status = 'active')::int active, count(*) filter (where status = 'replied')::int replied,
        count(*) filter (where status = 'completed')::int completed, count(*) filter (where status = 'stopped')::int stopped from sequence_enrolment where sequence_id = ${sequenceId}`))!;
    });
  }

  /** Open tasks assigned to the caller, due first. */
  async myTasks(ctx: RequestContext, status: 'open' | 'done' = 'open') {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select t.id, t.kind, t.title, t.due_at as "dueAt", t.status, t.person_id as "personId", p.name as "personName", s.name as "sequenceName"
      from sequence_task t left join person p on p.id = t.person_id join sequence_enrolment en on en.id = t.enrolment_id join sequence s on s.id = en.sequence_id
      where t.tenant_id = ${ctx.tenantId} and t.assignee_member_id = ${ctx.memberId} and t.status = ${status} order by t.due_at limit 200`));
  }

  async completeTask(ctx: RequestContext, id: string, outcome: 'done' | 'skipped' = 'done'): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`update sequence_task set status = ${outcome}, completed_at = now() where id = ${id} and tenant_id = ${ctx.tenantId} and assignee_member_id = ${ctx.memberId} and status = 'open'`);
      if (!r.rowCount) throw notFound('Open task not found');
    });
  }
}
