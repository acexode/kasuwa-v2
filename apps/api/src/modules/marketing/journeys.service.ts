import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  evaluateFilter, JourneyCondition, JourneyDefinition, JourneyEntry, JourneyGoal, validateJourney,
  type EngagementEvent, type Filter, type JourneyStep,
} from '@kasuwa/shared';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound, parse } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { CAMPAIGN_SECRET } from '../campaigns/campaigns.service';
import { signUnsubscribe } from '../campaigns/unsubscribe-token';
import { MAILER, type Mailer } from '../messaging/mailer/mailer';
import { renderMergeFields } from '../messaging/merge-fields';
import { TrackingService } from '../messaging/tracking.service';
import { NotificationService } from '../notifications/notifications.service';
import { writeTimeline } from '../workflows/timeline';
import { SendingPolicyService } from '../messaging/sending-policy.service';
import { emitMarketing } from './emit';
import { CHANNEL_SEND_PORT, CONSENT_PORT, denyConsentFallback, unavailableChannelFallback, type ChannelSendPort, type ConsentPort, type MarketingChannel } from './ports';
import { SendGateService } from './send-gate';
import { addMinutes, defaultSender, normalisePhone, primaryEmail, primaryPhone } from './util';

const MAX_STEPS_PER_RUN = 50;
const LEASE_MINUTES = 5;
const DEFAULT_WAIT_DAYS = 7;

type JourneyRow = {
  id: string; name: string; status: string; entry: unknown; definition: unknown; goal: unknown; exit_criteria: unknown; allow_reenrol: boolean; version: number; draft: JourneyDraft | null;
};
type JourneyDraft = { name?: string; entry: unknown; definition: unknown; goal: unknown };
type EnrolRow = {
  id: string; journey_id: string; person_id: string; status: string; current_step: string | null; next_run_at: string | null;
  wait_event: { event: string; since: string; stepId?: string } | null; wait_deadline: string | null; history: HistoryItem[]; version: number;
};
type HistoryItem = { step: string; type: string; at: string; result: string };

export const JourneyDraftInput = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  entry: z.record(z.string(), z.unknown()),
  definition: z.record(z.string(), z.unknown()),
  goal: z.record(z.string(), z.unknown()).nullable().optional(),
});

export const EnrolInput = z.object({ personIds: z.array(z.string().uuid()).min(1).max(1000) });

const minutesOf = (s: Record<string, unknown>): number => Number(s.minutes ?? 0) + Number(s.hours ?? 0) * 60 + Number(s.days ?? 0) * 1440;

@Injectable()
export class JourneysService {
  constructor(
    private readonly db: DbService,
    private readonly records: RecordsService,
    private readonly tracking: TrackingService,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(CAMPAIGN_SECRET) private readonly secret: string,
    @Optional() private readonly notifications?: NotificationService,
    @Optional() @Inject(CONSENT_PORT) private readonly consentPort?: ConsentPort,
    @Optional() @Inject(CHANNEL_SEND_PORT) private readonly channelPort?: ChannelSendPort,
    @Optional() private readonly policy?: SendingPolicyService,
  ) {}

  private readonly gate = new SendGateService();

  private get consent(): ConsentPort { return this.consentPort ?? denyConsentFallback; }
  private get channels(): ChannelSendPort { return this.channelPort ?? unavailableChannelFallback; }

  // ---- definition guard (used by the API before activating) --------------------------------------------------
  validate(def: unknown): string[] {
    const parsed = JourneyDefinition.safeParse(def);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    return validateJourney(parsed.data);
  }

  /** Problems that stop a definition from going live. */
  private problemsFor(entry: unknown, definition: unknown): string[] {
    const problems = this.validate(definition);
    if (!JourneyEntry.safeParse(entry).success) problems.push('The journey has no entry condition');
    if (!(definition as { steps?: unknown[] })?.steps?.length) problems.push('The journey has no steps');
    return problems;
  }

  /** Makes sure the journey's current version has a snapshot. Journeys activated for the first time get theirs here. */
  private async ensureVersion(tx: Tx, j: JourneyRow, tenantId: string): Promise<void> {
    await tx.execute(sql`insert into journey_version (tenant_id, journey_id, version, name, entry, definition, goal, exit_criteria)
      values (${tenantId}, ${j.id}, ${j.version}, ${j.name}, ${JSON.stringify(j.entry)}::jsonb, ${JSON.stringify(j.definition)}::jsonb, ${JSON.stringify(j.goal ?? null)}::jsonb, ${JSON.stringify(j.exit_criteria ?? null)}::jsonb)
      on conflict (journey_id, version) do nothing`);
  }

  /** The journey as it was at `version`: the definition, goal and exit criteria an enrolment on that version runs. Falls back to the live row when there is no snapshot. */
  private async pinned(tx: Tx, j: JourneyRow, version: number): Promise<JourneyRow> {
    const v = await row<{ definition: unknown; goal: unknown; exit_criteria: unknown }>(tx, sql`select definition, goal, exit_criteria from journey_version where journey_id = ${j.id} and version = ${version}`);
    return v ? { ...j, definition: v.definition, goal: v.goal, exit_criteria: v.exit_criteria } : j;
  }

  async getDraft(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const j = await row<JourneyRow>(tx, sql`select * from journey where id = ${id} and deleted_at is null`);
      if (!j) throw notFound('Journey not found');
      return { version: j.version, status: j.status, draft: j.draft };
    });
  }

  /** A live journey is never edited in place: changes are kept as a draft of the next version until they are published. */
  async saveDraft(ctx: RequestContext, id: string, body: unknown) {
    const input = parse(JourneyDraftInput, body);
    return this.db.withTenantTx(ctx, async (tx) => {
      const j = await row<JourneyRow>(tx, sql`select * from journey where id = ${id} and deleted_at is null for update`);
      if (!j) throw notFound('Journey not found');
      if (j.status === 'draft') throw conflict('This journey is not live yet; edit it directly');
      if (j.status === 'archived') throw conflict('An archived journey cannot be edited');
      const draft: JourneyDraft = { ...input, goal: input.goal ?? null };
      await tx.execute(sql`update journey set draft = ${JSON.stringify(draft)}::jsonb, updated_at = now() where id = ${id}`);
      return { version: j.version, nextVersion: j.version + 1, draft };
    });
  }

  async discardDraft(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`update journey set draft = null, updated_at = now() where id = ${id} and deleted_at is null`);
      if (!r.rowCount) throw notFound('Journey not found');
    });
  }

  /** Publishes the draft as the next version. New entries use it from now on; people already inside finish on the version they entered. */
  async publishChanges(ctx: RequestContext, id: string): Promise<{ version: number }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const j = await row<JourneyRow>(tx, sql`select * from journey where id = ${id} and deleted_at is null for update`);
      if (!j) throw notFound('Journey not found');
      if (!j.draft) throw conflict('There are no changes to publish');
      const d = j.draft;
      const problems = this.problemsFor(d.entry, d.definition);
      if (problems.length) throw badRequest('The journey is not valid', problems.map((message) => ({ field: 'definition', message })));
      await this.ensureVersion(tx, j, ctx.tenantId);
      const next = j.version + 1;
      const name = d.name ?? j.name;
      await tx.execute(sql`insert into journey_version (tenant_id, journey_id, version, name, entry, definition, goal, exit_criteria, published_by)
        values (${ctx.tenantId}, ${id}, ${next}, ${name}, ${JSON.stringify(d.entry)}::jsonb, ${JSON.stringify(d.definition)}::jsonb, ${JSON.stringify(d.goal ?? null)}::jsonb, ${JSON.stringify(j.exit_criteria ?? null)}::jsonb, ${JSON.stringify(ctx.actor)}::jsonb)`);
      await tx.execute(sql`update journey set name = ${name}, entry = ${JSON.stringify(d.entry)}::jsonb, definition = ${JSON.stringify(d.definition)}::jsonb, goal = ${JSON.stringify(d.goal ?? null)}::jsonb,
        version = ${next}, draft = null, updated_at = now() where id = ${id}`);
      await emitMarketing(tx, ctx.tenantId, ctx.actor, 'marketing.journey.published', 'journey', id, { version: next });
      return { version: next };
    });
  }

  /** Every published version with how many people entered on it and how many are still inside. */
  async versions(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const j = await row<JourneyRow>(tx, sql`select * from journey where id = ${id} and deleted_at is null`);
      if (!j) throw notFound('Journey not found');
      // Journeys that went live before versions existed (or were made live directly) get their version 1 on first look.
      if (j.status !== 'draft') await this.ensureVersion(tx, j, ctx.tenantId);
      const list = await rows<{ version: number; published_at: string; steps: number; entered: number; active: number }>(tx, sql`select v.version, v.published_at, jsonb_array_length(coalesce(v.definition->'steps', '[]'::jsonb))::int steps,
        (select count(*)::int from journey_enrolment e where e.journey_id = v.journey_id and e.version = v.version) entered,
        (select count(*)::int from journey_enrolment e where e.journey_id = v.journey_id and e.version = v.version and e.status = 'active') active
        from journey_version v where v.journey_id = ${id} order by v.version desc`);
      return { current: j.version, hasDraft: !!j.draft, versions: list.map((v) => ({ version: v.version, publishedAt: v.published_at, steps: v.steps, entered: v.entered, active: v.active, current: v.version === j.version })) };
    });
  }

  async activate(ctx: RequestContext, id: string): Promise<{ status: string }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const j = await row<JourneyRow>(tx, sql`select * from journey where id = ${id} and deleted_at is null for update`);
      if (!j) throw notFound('Journey not found');
      const problems = this.problemsFor(j.entry, j.definition);
      if (problems.length) throw badRequest('The journey is not valid', problems.map((message) => ({ field: 'definition', message })));
      await this.ensureVersion(tx, j, ctx.tenantId);
      await tx.execute(sql`update journey set status = 'active', updated_at = now() where id = ${id}`);
      return { status: 'active' };
    });
  }

  async setStatus(ctx: RequestContext, id: string, status: 'paused' | 'archived'): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`update journey set status = ${status}, updated_at = now() where id = ${id} and deleted_at is null`);
      if (!r.rowCount) throw notFound('Journey not found');
    });
  }

  // ---- enrolment ---------------------------------------------------------------------------------------------
  /** Enrols one person. Returns false when the journey is inactive, the person is already in it, or re-entry is not allowed. */
  async enrol(tenantId: string, journeyId: string, personId: string, opts: { source?: string; force?: boolean } = {}): Promise<boolean> {
    const ctx = systemContext(tenantId);
    const id = await this.db.withTenantTx(ctx, async (tx) => {
      const j = await row<JourneyRow>(tx, sql`select * from journey where id = ${journeyId} and deleted_at is null`);
      if (!j || (j.status !== 'active' && !opts.force)) return null;
      const def = JourneyDefinition.parse(j.definition);
      if (!def.start) return null;
      await this.ensureVersion(tx, j, tenantId);
      const prior = await row<{ n: number; active: number }>(tx, sql`select count(*)::int n, count(*) filter (where status = 'active')::int active from journey_enrolment where journey_id = ${journeyId} and person_id = ${personId}`);
      if (prior!.active > 0 || (prior!.n > 0 && !j.allow_reenrol)) return null;
      if (!(await row(tx, sql`select 1 from person where id = ${personId} and deleted_at is null`))) return null;
      const e = await row<{ id: string }>(tx, sql`insert into journey_enrolment (tenant_id, journey_id, person_id, current_step, next_run_at, version, history)
        values (${tenantId}, ${journeyId}, ${personId}, ${def.start}, now(), ${j.version}, ${JSON.stringify([{ step: '-', type: 'enrol', at: new Date().toISOString(), result: opts.source ?? 'manual' }])}::jsonb) returning id`);
      await emitMarketing(tx, tenantId, ctx.actor, 'marketing.journey.enrolled', 'person', personId, { journeyId, source: opts.source ?? 'manual' });
      return e!.id;
    });
    if (!id) return false;
    await this.advance(tenantId, id);
    return true;
  }

  async enrolMany(ctx: RequestContext, journeyId: string, personIds: string[]): Promise<{ enrolled: number; skipped: number }> {
    // Enrolment itself runs as the system actor, so the caller must be able to see the journey and the people first.
    await this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from journey where id = ${journeyId} and deleted_at is null`))) throw notFound('Journey not found');
      const visible = await row<{ n: number }>(tx, sql`select count(*)::int n from person where deleted_at is null and id in (select jsonb_array_elements_text(${JSON.stringify(personIds)}::jsonb)::uuid)`);
      if (visible!.n !== new Set(personIds).size) throw notFound('Some contacts were not found');
    });
    let enrolled = 0;
    for (const p of personIds) if (await this.enrol(ctx.tenantId, journeyId, p, { source: 'manual', force: false })) enrolled++;
    return { enrolled, skipped: personIds.length - enrolled };
  }

  private activeJourneys(tenantId: string, where: ReturnType<typeof sql>) {
    return this.db.withTenantTx(systemContext(tenantId), (tx) => rows<{ id: string }>(tx, sql`select id from journey where status = 'active' and deleted_at is null and ${where}`));
  }

  async onSegmentJoin(tenantId: string, segmentId: string, personIds: string[]): Promise<void> {
    for (const j of await this.activeJourneys(tenantId, sql`entry->>'kind' = 'segment' and entry->>'segmentId' = ${segmentId}`)) {
      for (const p of personIds) await this.enrol(tenantId, j.id, p, { source: `segment:${segmentId}` }).catch(() => false);
    }
  }

  async onForm(tenantId: string, formId: string, personId: string): Promise<void> {
    for (const j of await this.activeJourneys(tenantId, sql`entry->>'kind' = 'form' and entry->>'formId' = ${formId}`)) await this.enrol(tenantId, j.id, personId, { source: `form:${formId}` }).catch(() => false);
  }

  /** An engagement happened: resume enrolments waiting for it and start event-entry journeys. */
  async onEvent(tenantId: string, personId: string, event: EngagementEvent, detail: Record<string, unknown> = {}): Promise<void> {
    const ctx = systemContext(tenantId);
    const woken = await this.db.withTenantTx(ctx, async (tx) => {
      const waiting = await rows<{ id: string; journey_id: string; wait_event: { event: string; stepId?: string } }>(tx, sql`select id, journey_id, wait_event from journey_enrolment where person_id = ${personId} and status = 'active' and wait_event is not null and wait_event->>'event' = ${event}`);
      const ids: string[] = [];
      for (const w of waiting) {
        if (w.wait_event.stepId && detail.stepId && w.wait_event.stepId !== detail.stepId) continue;
        const cur = await row<{ current_step: string; version: number }>(tx, sql`select current_step, version from journey_enrolment where id = ${w.id}`);
        const jr = await row<JourneyRow>(tx, sql`select * from journey where id = ${w.journey_id}`);
        const def = JourneyDefinition.parse((await this.pinned(tx, jr!, cur!.version)).definition);
        const step = def.steps.find((s) => s.id === cur!.current_step);
        await tx.execute(sql`update journey_enrolment set wait_event = null, wait_deadline = null, current_step = ${step?.next ?? null}, next_run_at = now(),
          history = history || ${JSON.stringify([{ step: step?.id ?? '-', type: 'wait_until_event', at: new Date().toISOString(), result: `event:${event}` }])}::jsonb where id = ${w.id}`);
        ids.push(w.id);
      }
      return ids;
    });
    for (const id of woken) await this.advance(tenantId, id);
    for (const j of await this.activeJourneys(tenantId, sql`entry->>'kind' = 'event' and entry->>'event' = ${event}`)) await this.enrol(tenantId, j.id, personId, { source: `event:${event}` }).catch(() => false);
  }

  // ---- runtime -----------------------------------------------------------------------------------------------
  /** Cron: claims due enrolments with a short lease so concurrent workers never double-run one. */
  async tick(tenantId: string): Promise<number> {
    const ctx = systemContext(tenantId);
    const due = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; current_step: string | null; wait_event: unknown; journey_id: string }>(tx, sql`
      with picked as materialized (select id from journey_enrolment e where status = 'active' and next_run_at <= now() and exists (select 1 from journey j where j.id = e.journey_id and j.status = 'active') order by next_run_at limit 200 for update skip locked)
      update journey_enrolment set next_run_at = now() + make_interval(mins => ${LEASE_MINUTES}) where id in (select id from picked)
      returning id, current_step, wait_event, journey_id`));
    for (const d of due) {
      try {
        // A timed-out event wait takes the timeout branch.
        if (d.wait_event) await this.timeoutWait(tenantId, d.id);
        await this.advance(tenantId, d.id);
      } catch { /* the lease expires and the enrolment retries; permanent failures are written to its history by advance() */ }
    }
    return due.length;
  }

  private async timeoutWait(tenantId: string, enrolmentId: string): Promise<void> {
    await this.db.withTenantTx(systemContext(tenantId), async (tx) => {
      const e = await row<EnrolRow>(tx, sql`select * from journey_enrolment where id = ${enrolmentId} for update`);
      if (!e?.wait_event) return;
      const j = await this.pinned(tx, (await row<JourneyRow>(tx, sql`select * from journey where id = ${e.journey_id}`))!, e.version);
      const step = JourneyDefinition.parse(j.definition).steps.find((s) => s.id === e.current_step);
      await tx.execute(sql`update journey_enrolment set wait_event = null, wait_deadline = null, current_step = ${step?.timeoutNext ?? null},
        history = history || ${JSON.stringify([{ step: step?.id ?? '-', type: 'wait_until_event', at: new Date().toISOString(), result: 'timeout' }])}::jsonb where id = ${enrolmentId}`);
    });
  }

  private async finish(tx: Tx, id: string, status: 'completed' | 'goal_reached' | 'exited', reason?: string): Promise<void> {
    await tx.execute(sql`update journey_enrolment set status = ${status}, exit_reason = ${reason ?? null}, finished_at = now(), next_run_at = null, wait_event = null, wait_deadline = null where id = ${id}`);
  }

  private async goalMet(tx: Tx, ctx: RequestContext, personId: string, g: unknown, since: string): Promise<boolean> {
    const goal = JourneyGoal.safeParse(g);
    if (!goal.success) return false;
    const v = goal.data;
    if (v.kind === 'segment') return !!(await row(tx, sql`select 1 from segment_member where segment_id = ${v.segmentId} and record_id = ${personId}`));
    if (v.kind === 'engagement') return !!(await row(tx, sql`select 1 from marketing_activity where person_id = ${personId} and kind = ${v.event} and occurred_at >= ${since}`));
    const person = await this.records.get(tx, ctx, 'person', personId).catch(() => null);
    return !!person && evaluateFilter(v.filter as Filter, person);
  }

  /** Runs an enrolment until it waits or ends. Safe to call on any active enrolment. */
  async advance(tenantId: string, enrolmentId: string): Promise<void> {
    const ctx = systemContext(tenantId);
    for (let guard = 0; guard < MAX_STEPS_PER_RUN; guard++) {
      const keepGoing = await this.db.withTenantTx(ctx, async (tx) => {
        const e = await row<EnrolRow>(tx, sql`select * from journey_enrolment where id = ${enrolmentId} for update`);
        if (!e || e.status !== 'active' || e.wait_event) return false;
        const live = await row<JourneyRow>(tx, sql`select * from journey where id = ${e.journey_id}`);
        if (!live || live.status !== 'active') return false;
        // The enrolment runs on the version it entered, whatever has been published since.
        const j = await this.pinned(tx, live, e.version);
        const entered = (await row<{ entered_at: string }>(tx, sql`select entered_at from journey_enrolment where id = ${enrolmentId}`))!.entered_at;

        if (j.exit_criteria && (await this.goalMet(tx, ctx, e.person_id, j.exit_criteria, entered))) { await this.finish(tx, e.id, 'exited', 'exit_criteria'); return false; }
        if (j.goal && (await this.goalMet(tx, ctx, e.person_id, j.goal, entered))) { await this.finish(tx, e.id, 'goal_reached'); return false; }
        if (!e.current_step) { await this.finish(tx, e.id, 'completed'); return false; }

        const def = JourneyDefinition.parse(j.definition);
        const step = def.steps.find((s) => s.id === e.current_step);
        if (!step) { await this.finish(tx, e.id, 'exited', 'missing_step'); return false; }
        return this.runStep(tx, ctx, e, j, step);
      });
      if (!keepGoing) return;
    }
  }

  private async note(tx: Tx, e: EnrolRow, step: JourneyStep, result: string, next: string | null | undefined, patch: { runAt?: Date | null } = {}): Promise<void> {
    await tx.execute(sql`update journey_enrolment set current_step = ${next ?? null}, next_run_at = ${(patch.runAt === undefined ? new Date() : patch.runAt)?.toISOString() ?? null},
      history = history || ${JSON.stringify([{ step: step.id, type: step.type, at: new Date().toISOString(), result }])}::jsonb where id = ${e.id}`);
  }

  /** Executes one step in the caller's transaction. Returns true when the loop should immediately continue. */
  private async runStep(tx: Tx, ctx: RequestContext, e: EnrolRow, j: JourneyRow, step: JourneyStep): Promise<boolean> {
    const s = step.settings;
    switch (step.type) {
      case 'wait': {
        await this.note(tx, e, step, `wait ${minutesOf(s)}m`, step.next, { runAt: addMinutes(new Date(), Math.max(1, minutesOf(s))) });
        return false;
      }
      case 'wait_until_event': {
        const timeout = minutesOf({ minutes: s.timeoutMinutes, hours: s.timeoutHours, days: s.timeoutDays }) || DEFAULT_WAIT_DAYS * 1440;
        const deadline = addMinutes(new Date(), timeout);
        await tx.execute(sql`update journey_enrolment set wait_event = ${JSON.stringify({ event: s.event, since: new Date().toISOString(), stepId: s.stepId ?? null })}::jsonb, wait_deadline = ${deadline.toISOString()}, next_run_at = ${deadline.toISOString()},
          history = history || ${JSON.stringify([{ step: step.id, type: step.type, at: new Date().toISOString(), result: `waiting:${String(s.event)}` }])}::jsonb where id = ${e.id}`);
        return false;
      }
      case 'branch': {
        const yes = await this.conditionHolds(tx, ctx, e, step.condition);
        await this.note(tx, e, step, yes ? 'yes' : 'no', yes ? step.yes : step.no);
        return true;
      }
      case 'update_field': {
        const field = String(s.field ?? '');
        if (!field) { await this.finish(tx, e.id, 'exited', 'update_field_misconfigured'); return false; }
        await this.records.update(tx, ctx, 'person', e.person_id, { [field]: s.value });
        await this.note(tx, e, step, `set ${field}`, step.next);
        return true;
      }
      case 'add_to_list': {
        const p = await row<{ emails: Record<string, unknown> | null }>(tx, sql`select emails from person where id = ${e.person_id}`);
        const email = primaryEmail(p?.emails);
        if (email && s.listId) await tx.execute(sql`insert into campaign_list_member (tenant_id, list_id, email, person_id) select ${ctx.tenantId}, ${String(s.listId)}::uuid, ${email}, ${e.person_id} where exists (select 1 from campaign_list where id = ${String(s.listId)}::uuid) on conflict do nothing`);
        await this.note(tx, e, step, email ? 'added' : 'no email', step.next);
        return true;
      }
      case 'notify_owner': {
        const p = await row<{ owner_id: string | null }>(tx, sql`select owner_id from person where id = ${e.person_id}`);
        if (p?.owner_id && this.notifications) {
          await this.notifications.notify(ctx.tenantId, { memberIds: [p.owner_id], type: 'marketing.journey', title: String(s.title ?? 'Journey update'), body: String(s.body ?? j.name), link: `/objects/person/${e.person_id}` });
        }
        await this.note(tx, e, step, p?.owner_id ? 'notified' : 'no owner', step.next);
        return true;
      }
      case 'send_email':
      case 'send_whatsapp':
      case 'send_sms':
        return this.runSend(tx, ctx, e, j, step);
    }
  }

  private async conditionHolds(tx: Tx, ctx: RequestContext, e: EnrolRow, raw: unknown): Promise<boolean> {
    const c = JourneyCondition.safeParse(raw);
    if (!c.success) return false;
    const cond = c.data;
    if (cond.kind === 'score') {
      const r = await row<{ score: number }>(tx, sql`select score from lead_score where person_id = ${e.person_id}`);
      return (r?.score ?? 0) >= cond.min;
    }
    if (cond.kind === 'field') {
      const person = await this.records.get(tx, ctx, 'person', e.person_id).catch(() => null);
      return !!person && evaluateFilter(cond.filter as Filter, person);
    }
    const since = cond.withinHours ? new Date(Date.now() - cond.withinHours * 3_600_000).toISOString() : (await row<{ entered_at: string }>(tx, sql`select entered_at from journey_enrolment where id = ${e.id}`))!.entered_at;
    const hit = await row(tx, sql`select 1 from marketing_activity where person_id = ${e.person_id} and kind = ${cond.event} and occurred_at >= ${since} ${cond.stepId ? sql`and detail->>'stepId' = ${cond.stepId}` : sql``} limit 1`);
    return !!hit;
  }

  private async runSend(tx: Tx, ctx: RequestContext, e: EnrolRow, j: JourneyRow, step: JourneyStep): Promise<boolean> {
    const s = step.settings;
    const channel: MarketingChannel = step.type === 'send_email' ? 'email' : step.type === 'send_whatsapp' ? 'whatsapp' : 'sms';
    const person = await row<{ id: string; name: { firstName?: string; lastName?: string }; emails: Record<string, unknown> | null; phones: Record<string, unknown> | null; job_title: string | null; city: string | null }>(
      tx, sql`select id, name, emails, phones, job_title, city from person where id = ${e.person_id} and deleted_at is null`);
    if (!person) { await this.finish(tx, e.id, 'exited', 'person_missing'); return false; }

    // Marketing sends need an affirmative consent decision. The fallback port denies, so nothing is sent until consent is wired.
    const decision = await this.gate.check(tx, ctx.tenantId, this.consent, { personId: person.id, channel, purpose: 'marketing' });
    if (!decision.allowed) {
      // Quiet hours and a full frequency cap both wait: the person keeps their place and the step runs at the next free slot.
      if ((decision.reason === 'quiet_hours' || decision.reason === 'frequency_cap' || decision.reason === 'blocked_day') && decision.retryAt) {
        await tx.execute(sql`update journey_enrolment set next_run_at = ${decision.retryAt.toISOString()} where id = ${e.id}`);
        return false;
      }
      await this.finish(tx, e.id, 'exited', decision.reason ?? 'no_consent');
      await tx.execute(sql`update journey_enrolment set history = history || ${JSON.stringify([{ step: step.id, type: step.type, at: new Date().toISOString(), result: `blocked:${decision.reason ?? 'no_consent'}` }])}::jsonb where id = ${e.id}`);
      return false;
    }

    const mergeCtx = { person: { name: person.name, jobTitle: person.job_title, city: person.city }, journey: { name: j.name } };
    const sendId = (await row<{ id: string }>(tx, sql`select gen_random_uuid() as id`))!.id;
    let to: string;
    try {
      if (channel === 'email') {
        const email = primaryEmail(person.emails);
        const sender = await defaultSender(tx, ctx.tenantId);
        const from = String(s.fromEmail || sender.email || process.env.MARKETING_FROM_EMAIL || '');
        if (!email || !from) { await this.finish(tx, e.id, 'exited', !email ? 'no_email' : 'no_from_address'); return false; }
        if (await row(tx, sql`select 1 from email_suppression where tenant_id = ${ctx.tenantId} and email = ${email}`)) { await this.finish(tx, e.id, 'exited', 'suppressed'); return false; }
        to = email;
        const base = process.env.PUBLIC_BASE_URL ?? 'http://localhost:4100';
        const token = signUnsubscribe(this.secret, { t: ctx.tenantId, e: email, d: sendId, topic: null });
        const pageUrl = `${process.env.WEB_URL ?? 'http://localhost:3100'}/unsubscribe/${token}`;
        let html = renderMergeFields(String(s.html ?? ''), { ...mergeCtx, unsubscribeUrl: pageUrl }, { html: true });
        if (!html.includes(pageUrl)) html += `<p style="font-size:12px;color:#666"><a href="${pageUrl}">Unsubscribe</a></p>`;
        // Same workspace rules as campaigns: verified sending domain, monthly email limit, tracking and reply-to settings.
        const gate = await this.policy?.gate(ctx.tenantId, from, tx);
        if (gate && !gate.ok) throw new Error(gate.reason === 'usage_limit' ? 'usage_limit' : gate.reason);
        const ws = this.policy ? await this.policy.getIn(tx, ctx.tenantId) : null;
        const out = await this.tracking.instrument(tx, { tenantId: ctx.tenantId, deliveryId: sendId }, html, { opens: ws?.trackOpens ?? true, clicks: ws?.trackClicks ?? true });
        await this.mailer.send({
          replyTo: ws?.replyTo ?? undefined,
          from: (s.fromName || (!s.fromEmail && sender.name)) ? { email: from, name: String(s.fromName || sender.name) } : from, to, subject: renderMergeFields(String(s.subject ?? ''), mergeCtx), html: out.html, messageId: `<${sendId}@journeys.kasuwa>`,
          headers: { 'List-Unsubscribe': `<${base}/api/v1/public/unsubscribe/${token}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', Precedence: 'bulk' },
        });
        await this.policy?.recordSent(ctx.tenantId, { journeyId: j.id });
      } else {
        const phone = primaryPhone(person.phones) ?? (typeof s.to === 'string' ? normalisePhone(s.to) : null);
        if (!phone) { await this.finish(tx, e.id, 'exited', 'no_phone'); return false; }
        if (await row(tx, sql`select 1 from marketing_optout where tenant_id = ${ctx.tenantId} and channel = ${channel} and phone = ${phone}`)) { await this.finish(tx, e.id, 'exited', 'opted_out'); return false; }
        to = phone;
        if (!this.channels.configured) { await this.finish(tx, e.id, 'exited', 'channel_not_configured'); return false; }
        const template = s.template as { name: string; language?: string; params?: string[] } | undefined;
        await this.channels.send(ctx.tenantId, {
          channel, to, personId: person.id,
          ...(template ? { template: { name: template.name, language: template.language ?? 'en', params: template.params?.map((p) => renderMergeFields(p, mergeCtx)) } } : { text: renderMergeFields(String(s.text ?? ''), mergeCtx) }),
        });
      }
    } catch (err) {
      await this.note(tx, e, step, `send failed: ${(err as Error).message.slice(0, 120)}`, step.next);
      return true;
    }
    await this.gate.record(tx, ctx.tenantId, { personId: person.id, channel, source: 'journey', sourceId: j.id });
    await tx.execute(sql`insert into journey_send (id, tenant_id, journey_id, enrolment_id, step_id, person_id, channel, to_address) values (${sendId}, ${ctx.tenantId}, ${j.id}, ${e.id}, ${step.id}, ${person.id}, ${channel}, ${to})`);
    await writeTimeline(tx, ctx, { name: 'marketing.journey-sent', targetObject: 'person', targetId: person.id, properties: { journeyId: j.id, journey: j.name, step: step.id, channel } });
    await this.note(tx, e, step, `sent ${channel}`, step.next);
    return true;
  }

  // ---- reads -------------------------------------------------------------------------------------------------
  async enrolments(ctx: RequestContext, journeyId: string, status?: string, limit = 100, version?: number) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from journey where id = ${journeyId} and deleted_at is null`))) throw notFound('Journey not found');
      const r = await rows<EnrolRow & { exit_reason: string | null; entered_at: string; finished_at: string | null }>(tx, sql`select * from journey_enrolment where journey_id = ${journeyId} ${status ? sql`and status = ${status}` : sql``} ${version ? sql`and version = ${version}` : sql``} order by entered_at desc limit ${Math.min(limit, 500)}`);
      return r.map((x) => ({ id: x.id, personId: x.person_id, status: x.status, currentStep: x.current_step, nextRunAt: x.next_run_at, exitReason: x.exit_reason, enteredAt: x.entered_at, finishedAt: x.finished_at, version: x.version, history: x.history }));
    });
  }

  async stats(ctx: RequestContext, journeyId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from journey where id = ${journeyId} and deleted_at is null`))) throw notFound('Journey not found');
      const r = await row<Record<string, number>>(tx, sql`select count(*)::int enrolled, count(*) filter (where status = 'active')::int active, count(*) filter (where status = 'completed')::int completed,
        count(*) filter (where status = 'goal_reached')::int "goalReached", count(*) filter (where status = 'exited')::int exited from journey_enrolment where journey_id = ${journeyId}`);
      return r!;
    });
  }

  async exitEnrolment(ctx: RequestContext, enrolmentId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`update journey_enrolment set status = 'exited', exit_reason = 'manual', finished_at = now(), next_run_at = null, wait_event = null where id = ${enrolmentId} and status = 'active'`);
      if (!r.rowCount) throw conflict('The enrolment is not active');
    });
  }
}
