import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { forbidden, notFound, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { LOW_CSAT, callRef, deriveFlags, flagRank, orderFlags, type CallFlag, type FlagKind, type FlagSeverity, type TranscriptLine } from './review.logic';
import { QaService } from './qa.service';
import { QaSettingsService } from './qa-settings.service';

export const REVIEW_TABS = ['to_review', 'reviewed', 'all'] as const;
export type ReviewTab = (typeof REVIEW_TABS)[number];

/** Flagged calls this recent show in the queue before anyone has scored them. */
export const NOT_SCORED_DAYS = 30;

type QueueRow = {
  id: string; status: string; call_id: string; score: string | null; campaign: string | null; started_at: string | null; duration_seconds: number | null; agent_name: string | null; ticket_id: string | null;
};
type QueueOut = {
  evaluationId: string | null; callId: string; ref: string; status: string; score: number | null; agentName: string | null; queue: string | null; startedAt: string | null; durationSeconds: number | null; flags: CallFlag[];
};
type StoredFlag = { call_id: string; kind: FlagKind; severity: FlagSeverity; at_ms: number | null; evidence: Record<string, unknown> | null };

/** Reads the stored flags, the transcript and the CSAT answer of the given calls, and returns each call's flags, most serious first. */
async function flagsFor(tx: Tx, callIds: string[], silenceMs: number): Promise<Map<string, CallFlag[]>> {
  const out = new Map<string, CallFlag[]>(callIds.map((id) => [id, []]));
  if (!callIds.length) return out;
  const list = sql.join(callIds.map((id) => sql`${id}::uuid`), sql`, `);
  const stored = await rows<StoredFlag>(tx, sql`select call_id, kind, severity, at_ms, evidence from qa_call_flag where call_id in (${list})`);
  const transcripts = await rows<{ call_id: string; lines: TranscriptLine[] }>(tx, sql`select call_id, lines from call_transcript where call_id in (${list})`);
  const csat = await rows<{ call_id: string; score: number }>(tx, sql`select c.id as call_id, min(sr.score)::int as score from call_record c join survey_response sr on (sr.call_id = c.id or (sr.ticket_id is not null and sr.ticket_id = c.ticket_id))
    where c.id in (${list}) and sr.kind = 'csat' and sr.score is not null and sr.deleted_at is null group by c.id`);
  const lines = new Map(transcripts.map((t) => [t.call_id, t.lines]));
  const score = new Map(csat.map((c) => [c.call_id, c.score]));
  for (const id of callIds) {
    const mine: CallFlag[] = stored.filter((f) => f.call_id === id).map((f) => ({ kind: f.kind, severity: f.severity, atMs: f.at_ms, value: null, evidence: f.evidence }));
    mine.push(...deriveFlags(lines.get(id) ?? [], score.get(id) ?? null, silenceMs));
    out.set(id, orderFlags(mine));
  }
  return out;
}

@Injectable()
export class QaReviewService {
  constructor(
    private readonly db: DbService,
    private readonly permissions: PermissionService,
    private readonly outbox: OutboxService,
    private readonly qa: QaService,
    private readonly settings: QaSettingsService,
  ) {}

  private canManage(ctx: RequestContext): boolean {
    return this.permissions.hasFlag(ctx, PermissionFlag.QA_MANAGE);
  }

  /** The review queue: evaluations the caller may work on, flagged calls first. Managers see all, evaluators their own. */
  async queue(ctx: RequestContext, f: { tab: ReviewTab; q?: string }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const mine = this.canManage(ctx) ? sql`true` : sql`e.evaluator_id = ${ctx.memberId}`;
      const base = sql`from qa_evaluation e join call_record c on c.id = e.call_id and c.deleted_at is null
        left join tenant_member tm on tm.id = e.agent_id left join "user" u on u.id = tm.user_id
        where e.calibration_id is null and ${mine}`;
      const counts = (await row<{ to_review: string; reviewed: string; total: string }>(tx, sql`select count(*) filter (where e.status = 'DRAFT') as to_review,
        count(*) filter (where e.status <> 'DRAFT') as reviewed, count(*) as total ${base}`))!;
      const tab = f.tab === 'to_review' ? sql`e.status = 'DRAFT'` : f.tab === 'reviewed' ? sql`e.status <> 'DRAFT'` : sql`true`;
      const like = f.q ? `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
      const search = like ? sql`(coalesce(u.name, '') ilike ${like} or coalesce(c.campaign, '') ilike ${like} or replace(c.id::text, '-', '') ilike ${like})` : sql`true`;
      const rs = await rows<QueueRow>(tx, sql`select e.id, e.status, e.call_id, e.score, c.campaign, c.started_at, c.duration_seconds, c.ticket_id, coalesce(nullif(u.name, ''), u.email) as agent_name
        ${base} and ${tab} and ${search} order by c.started_at desc nulls last limit 200`);
      // Flagged calls nobody has evaluated yet. Only managers see them, since there is no evaluator to own them.
      const silenceSeconds = (await this.settings.load(tx)).longSilenceSeconds;
      const unscored = this.canManage(ctx) && f.tab !== 'reviewed' ? await this.notScored(tx, f.q ? like : null, silenceSeconds) : [];
      const flags = await flagsFor(tx, [...rs.map((r) => r.call_id), ...unscored.map((r) => r.call_id)], silenceSeconds * 1000);
      const items: QueueOut[] = rs.map((r) => ({
        evaluationId: r.id as string | null, callId: r.call_id, ref: callRef(r.call_id), status: r.status, score: r.score === null ? null : Number(r.score), agentName: r.agent_name, queue: r.campaign,
        startedAt: r.started_at ? toIso(r.started_at) : null, durationSeconds: r.duration_seconds, flags: flags.get(r.call_id) ?? [],
      }));
      items.push(...unscored.map((r) => ({
        evaluationId: null, callId: r.call_id, ref: callRef(r.call_id), status: 'NOT_SCORED', score: null, agentName: r.agent_name, queue: r.campaign,
        startedAt: r.started_at ? toIso(r.started_at) : null, durationSeconds: r.duration_seconds, flags: flags.get(r.call_id) ?? [],
      })));
      items.sort((a, b) => Math.min(...a.flags.map(flagRank), 3) - Math.min(...b.flags.map(flagRank), 3));
      const active = await row<{ name: string }>(tx, sql`select name from qa_scorecard where active order by created_at desc limit 1`);
      const extra = this.canManage(ctx) ? await this.notScoredCount(tx, silenceSeconds) : 0;
      return { counts: { toReview: Number(counts.to_review) + extra, reviewed: Number(counts.reviewed), all: Number(counts.total) + extra }, scorecard: active?.name ?? null, items };
    });
  }

  private notScoredWhere(like: string | null, silenceSeconds: number) {
    const search = like ? sql`(coalesce(u.name, '') ilike ${like} or coalesce(c.campaign, '') ilike ${like} or replace(c.id::text, '-', '') ilike ${like})` : sql`true`;
    return sql`from call_record c left join tenant_member tm on tm.id = c.agent_id left join "user" u on u.id = tm.user_id
      where c.deleted_at is null and c.started_at >= now() - make_interval(days => ${NOT_SCORED_DAYS})
        and not exists (select 1 from qa_evaluation e where e.call_id = c.id and e.calibration_id is null)
        and (exists (select 1 from qa_call_flag f where f.call_id = c.id and f.kind in ('notice_not_played', 'id_check_skipped', 'review_requested'))
          or exists (select 1 from call_transcript t where t.call_id = c.id and exists (
            select 1 from (select (l->>'atMs')::numeric as at_ms, lag((l->>'atMs')::numeric) over (order by (l->>'atMs')::numeric) as prev_ms
              from jsonb_array_elements(t.lines) l where jsonb_typeof(l->'atMs') = 'number') g where g.at_ms - g.prev_ms >= ${silenceSeconds * 1000}))
          or exists (select 1 from survey_response sr where (sr.call_id = c.id or (sr.ticket_id is not null and sr.ticket_id = c.ticket_id)) and sr.kind = 'csat' and sr.score <= ${LOW_CSAT} and sr.deleted_at is null))
        and ${search}`;
  }

  private notScored(tx: Tx, like: string | null, silenceSeconds: number) {
    return rows<{ call_id: string; campaign: string | null; started_at: string | null; duration_seconds: number | null; agent_name: string | null }>(tx, sql`select c.id as call_id, c.campaign, c.started_at, c.duration_seconds,
      coalesce(nullif(u.name, ''), u.email) as agent_name ${this.notScoredWhere(like, silenceSeconds)} order by c.started_at desc nulls last limit 100`);
  }

  private async notScoredCount(tx: Tx, silenceSeconds: number): Promise<number> {
    return Number((await row<{ n: string }>(tx, sql`select count(*) as n ${this.notScoredWhere(null, silenceSeconds)}`))?.n ?? 0);
  }

  /** A supervisor asks for a call to be scored: it enters the queue as Not scored with that reason, until someone scores it. */
  async requestReview(ctx: RequestContext, callId: string, note?: string): Promise<{ requested: boolean }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const call = await row<{ programme_id: string | null }>(tx, sql`select programme_id from call_record where id = ${callId} and deleted_at is null`);
      if (!call) throw notFound('Call not found');
      const evidence = { requestedBy: ctx.memberId ?? null, ...(note ? { note } : {}) };
      const r = await tx.execute(sql`insert into qa_call_flag (tenant_id, programme_id, call_id, kind, severity, source, evidence)
        values (${ctx.tenantId}, ${call.programme_id}, ${callId}, 'review_requested', 'warning', 'manual', ${JSON.stringify(evidence)}::jsonb) on conflict (call_id, kind) do nothing`);
      return { requested: (r.rowCount ?? 0) > 0 };
    });
  }

  /** Opens a flagged call that has no evaluation yet: creates a draft with the default (newest active) scorecard, or returns the one that exists. */
  async startReview(ctx: RequestContext, callId: string): Promise<{ evaluationId: string; created: boolean }> {
    if (!this.canManage(ctx)) throw forbidden('Only a QA manager can start a review');
    return this.db.withTenantTx(ctx, async (tx) => {
      const call = await row<{ agent_id: string | null; programme_id: string | null }>(tx, sql`select agent_id, programme_id from call_record where id = ${callId} and deleted_at is null`);
      if (!call) throw notFound('Call not found');
      const existing = await row<{ id: string }>(tx, sql`select id from qa_evaluation where call_id = ${callId} and calibration_id is null order by created_at limit 1`);
      if (existing) return { evaluationId: existing.id, created: false };
      const sc = await row<{ id: string }>(tx, sql`select id from qa_scorecard where active order by created_at desc limit 1`);
      if (!sc) throw unprocessable('Create an active scorecard before scoring calls');
      const e = await row<{ id: string }>(tx, sql`insert into qa_evaluation (tenant_id, programme_id, call_id, scorecard_id, evaluator_id, agent_id)
        values (${ctx.tenantId}, ${call.programme_id}, ${callId}, ${sc.id}, ${ctx.memberId}, ${call.agent_id}) returning id`);
      return { evaluationId: e!.id, created: true };
    });
  }

  /** Everything the review screen shows beside the evaluation: the call, its flags, timestamped coaching notes and any compliance risk. */
  async review(ctx: RequestContext, id: string) {
    const base = await this.qa.getEvaluation(ctx, id); // 404s when the caller may not see it
    return this.db.withTenantTx(ctx, async (tx) => {
      const c = await row<{
        id: string; campaign: string | null; direction: string; started_at: string | null; duration_seconds: number | null; recording_ref: string | null; mos: string | null; jitter_ms: number | null; packet_loss_pct: string | null;
        agent_name: string | null; contact_name: string | null;
      }>(tx, sql`select c.id, c.campaign, c.direction, c.started_at, c.duration_seconds, c.recording_ref, c.mos, c.jitter_ms, c.packet_loss_pct,
          coalesce(nullif(u.name, ''), u.email) as agent_name, nullif(concat_ws(' ', p.name->>'firstName', p.name->>'lastName'), '') as contact_name
        from call_record c left join tenant_member tm on tm.id = ${base.agentId} left join "user" u on u.id = tm.user_id left join person p on p.id = c.person_id where c.id = ${base.callId}`);
      if (!c) throw notFound('Call not found');
      const flags = (await flagsFor(tx, [c.id], (await this.settings.load(tx)).longSilenceSeconds * 1000)).get(c.id) ?? [];
      const notes = await rows<{ id: string; at_ms: number; body: string; shared: boolean; author: string | null; created_at: string }>(tx, sql`select n.id, n.at_ms, n.body, n.shared, coalesce(nullif(u.name, ''), u.email) as author, n.created_at
        from qa_coaching_note n left join tenant_member tm on tm.id = n.author_id left join "user" u on u.id = tm.user_id
        where n.evaluation_id = ${id} ${this.canManage(ctx) || base.evaluatorId === ctx.memberId ? sql`` : sql`and n.shared`} order by n.at_ms, n.created_at`);
      const risk = await row<{ id: string; created_at: string }>(tx, sql`select id, created_at from qa_compliance_risk where evaluation_id = ${id} and status = 'OPEN' order by created_at desc limit 1`);
      return {
        ...base,
        call: {
          id: c.id, ref: callRef(c.id), queue: c.campaign, direction: c.direction, startedAt: c.started_at ? toIso(c.started_at) : null, durationSeconds: c.duration_seconds,
          hasRecording: c.recording_ref !== null, mos: c.mos === null ? null : Number(c.mos), jitterMs: c.jitter_ms, packetLossPct: c.packet_loss_pct === null ? null : Number(c.packet_loss_pct),
          agentName: c.agent_name, contactName: c.contact_name,
        },
        flags,
        coaching: notes.map((n) => ({ id: n.id, atMs: n.at_ms, body: n.body, shared: n.shared, author: n.author, createdAt: toIso(n.created_at) })),
        complianceRisk: risk ? { id: risk.id, raisedAt: toIso(risk.created_at) } : null,
      };
    });
  }

  private async editable(ctx: RequestContext, tx: Tx, id: string) {
    const e = await row<{ id: string; call_id: string; agent_id: string | null; evaluator_id: string | null; programme_id: string | null }>(tx, sql`select id, call_id, agent_id, evaluator_id, programme_id from qa_evaluation where id = ${id}`);
    if (!e) throw notFound('Evaluation not found');
    if (!this.canManage(ctx) && e.evaluator_id !== ctx.memberId) throw forbidden('Only the evaluator or a QA manager can do this');
    return e;
  }

  async addCoachingNote(ctx: RequestContext, id: string, input: { atMs: number; body: string; shared: boolean }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const e = await this.editable(ctx, tx, id);
      const n = await row<{ id: string }>(tx, sql`insert into qa_coaching_note (tenant_id, programme_id, evaluation_id, at_ms, body, shared, author_id)
        values (${ctx.tenantId}, ${e.programme_id}, ${id}, ${input.atMs}, ${input.body}, ${input.shared}, ${ctx.memberId}) returning id`);
      if (input.shared) await this.outbox.emit(tx, ctx, { type: 'qa.coaching_shared', object: 'call', recordId: e.call_id, payload: { evaluationId: id, agentId: e.agent_id, programmeId: e.programme_id } });
      return { id: n!.id };
    });
  }

  async raiseRisk(ctx: RequestContext, id: string, note?: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const e = await this.editable(ctx, tx, id);
      const open = await row<{ id: string }>(tx, sql`select id from qa_compliance_risk where evaluation_id = ${id} and status = 'OPEN' limit 1`);
      if (open) return { id: open.id, created: false };
      const r = await row<{ id: string }>(tx, sql`insert into qa_compliance_risk (tenant_id, programme_id, evaluation_id, call_id, note, raised_by)
        values (${ctx.tenantId}, ${e.programme_id}, ${id}, ${e.call_id}, ${note ?? null}, ${ctx.memberId}) returning id`);
      await this.outbox.emit(tx, ctx, { type: 'qa.compliance_risk_raised', object: 'call', recordId: e.call_id, payload: { evaluationId: id, riskId: r!.id, callId: e.call_id, agentId: e.agent_id, programmeId: e.programme_id } });
      return { id: r!.id, created: true };
    });
  }
}
