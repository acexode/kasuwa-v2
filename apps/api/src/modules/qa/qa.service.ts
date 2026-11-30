import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { AiGateway } from '../ai/gateway/gateway.service';
import { TranscriptsService } from '../telephony/transcripts.service';
import {
  calibrationReport, sample, scoreEvaluation, seededRandom, SectionsSchema, type Answers, type AnswerValue, type Section, normalise,
} from './scoring';

type ScorecardRow = { id: string; programme_id: string | null; name: string; sections: Section[]; pass_mark: string; active: boolean };
type EvalRow = {
  id: string; programme_id: string | null; call_id: string; scorecard_id: string; evaluator_id: string | null; agent_id: string | null; status: string; answers: Answers;
  score: string | null; auto_failed: boolean; passed: boolean | null; ai_generated: boolean; ai_model: string | null; feedback: string | null; coaching_notes: string | null;
  calibration_id: string | null; submitted_at: string | null; created_at: string; notes: Record<string, string>;
};
type RuleRow = { id: string; programme_id: string | null; name: string; scorecard_id: string; criteria: SamplingCriteria; percent: string; per_agent_max: number | null; evaluator_id: string | null; active: boolean; last_run_at: string | null };

export type SamplingCriteria = { campaign?: string; direction?: 'INBOUND' | 'OUTBOUND'; minDurationSeconds?: number; dispositionCode?: string; sinceHours?: number };

const evalView = (e: EvalRow) => ({
  id: e.id, callId: e.call_id, scorecardId: e.scorecard_id, evaluatorId: e.evaluator_id, agentId: e.agent_id, status: e.status, answers: e.answers,
  score: e.score === null ? null : Number(e.score), autoFailed: e.auto_failed, passed: e.passed, aiGenerated: e.ai_generated, aiModel: e.ai_model, feedback: e.feedback,
  coachingNotes: e.coaching_notes, notes: e.notes ?? {}, calibrationId: e.calibration_id, submittedAt: e.submitted_at ? toIso(e.submitted_at) : null, createdAt: toIso(e.created_at),
});

@Injectable()
export class QaService {
  constructor(
    private readonly db: DbService,
    private readonly permissions: PermissionService,
    private readonly outbox: OutboxService,
    private readonly gateway: AiGateway,
    private readonly transcripts: TranscriptsService,
  ) {}

  private manage(ctx: RequestContext): void {
    this.permissions.assertFlag(ctx, PermissionFlag.QA_MANAGE);
  }
  private canManage(ctx: RequestContext): boolean {
    return this.permissions.hasFlag(ctx, PermissionFlag.QA_MANAGE);
  }

  // ---- scorecards -----------------------------------------------------------------------------------------------------

  private parseSections(input: unknown): Section[] {
    const p = SectionsSchema.safeParse(input);
    if (!p.success) throw unprocessable('Invalid scorecard', p.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    return p.data;
  }

  async listScorecards(ctx: RequestContext) {
    const rs = await this.db.withTenantTx(ctx, (tx) => rows<ScorecardRow>(tx, sql`select * from qa_scorecard order by name`));
    return rs.map((r) => ({ id: r.id, name: r.name, programmeId: r.programme_id, passMark: Number(r.pass_mark), active: r.active, sections: r.sections }));
  }

  async createScorecard(ctx: RequestContext, input: { name: string; sections: unknown; passMark?: number; programmeId?: string | null }) {
    this.manage(ctx);
    const sections = this.parseSections(input.sections);
    const r = await this.db.withTenantTx(ctx, (tx) => row<ScorecardRow>(tx, sql`insert into qa_scorecard (tenant_id, programme_id, name, sections, pass_mark)
      values (${ctx.tenantId}, ${input.programmeId ?? null}, ${input.name}, ${JSON.stringify(sections)}::jsonb, ${input.passMark ?? 80}) returning *`));
    return { id: r!.id, name: r!.name, passMark: Number(r!.pass_mark), sections };
  }

  async updateScorecard(ctx: RequestContext, id: string, patch: { name?: string; sections?: unknown; passMark?: number; active?: boolean }) {
    this.manage(ctx);
    const sections = patch.sections === undefined ? undefined : this.parseSections(patch.sections);
    const r = await this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<ScorecardRow>(tx, sql`select * from qa_scorecard where id = ${id} for update`);
      if (!cur) throw notFound('Scorecard not found');
      // Submitted evaluations were scored against these sections: changing them would silently change history.
      if (sections && JSON.stringify(sections) !== JSON.stringify(cur.sections) && (await row(tx, sql`select 1 from qa_evaluation where scorecard_id = ${id} and status <> 'DRAFT' limit 1`))) {
        throw conflict('This scorecard already has submitted evaluations; duplicate it to change the questions');
      }
      return row<ScorecardRow>(tx, sql`update qa_scorecard set name = ${patch.name ?? cur.name}, sections = ${JSON.stringify(sections ?? cur.sections)}::jsonb,
        pass_mark = ${patch.passMark ?? cur.pass_mark}, active = ${patch.active ?? cur.active}, updated_at = now() where id = ${id} returning *`);
    });
    return { id: r!.id, name: r!.name, passMark: Number(r!.pass_mark), active: r!.active, sections: r!.sections };
  }

  async deleteScorecard(ctx: RequestContext, id: string): Promise<void> {
    this.manage(ctx);
    await this.db.withTenantTx(ctx, async (tx) => {
      if (await row(tx, sql`select 1 from qa_evaluation where scorecard_id = ${id} limit 1`)) throw conflict('This scorecard has evaluations; deactivate it instead');
      if (!(await rows(tx, sql`delete from qa_scorecard where id = ${id} returning id`)).length) throw notFound('Scorecard not found');
    });
  }

  private async scorecard(tx: Tx, id: string): Promise<ScorecardRow> {
    const s = await row<ScorecardRow>(tx, sql`select * from qa_scorecard where id = ${id}`);
    if (!s) throw notFound('Scorecard not found');
    return s;
  }

  // ---- evaluations ----------------------------------------------------------------------------------------------------

  private async loadEval(tx: Tx, id: string): Promise<EvalRow> {
    const e = await row<EvalRow>(tx, sql`select * from qa_evaluation where id = ${id}`);
    if (!e) throw notFound('Evaluation not found');
    return e;
  }

  /** Managers see everything; an evaluator their own; an agent only their own submitted evaluations. */
  private visible(ctx: RequestContext, e: EvalRow): boolean {
    if (this.canManage(ctx)) return true;
    if (e.evaluator_id && e.evaluator_id === ctx.memberId) return true;
    return !!ctx.memberId && e.agent_id === ctx.memberId && e.status !== 'DRAFT';
  }

  async createEvaluation(ctx: RequestContext, input: { callId: string; scorecardId: string; evaluatorId?: string | null }) {
    this.manage(ctx);
    return this.db.withTenantTx(ctx, async (tx) => {
      const call = await row<{ id: string; agent_id: string | null; programme_id: string | null }>(tx, sql`select id, agent_id, programme_id from call_record where id = ${input.callId} and deleted_at is null`);
      if (!call) throw notFound('Call not found');
      await this.scorecard(tx, input.scorecardId);
      const e = await row<EvalRow>(tx, sql`insert into qa_evaluation (tenant_id, programme_id, call_id, scorecard_id, evaluator_id, agent_id)
        values (${ctx.tenantId}, ${call.programme_id}, ${call.id}, ${input.scorecardId}, ${input.evaluatorId ?? ctx.memberId}, ${call.agent_id}) returning *`);
      return evalView(e!);
    });
  }

  async listEvaluations(ctx: RequestContext, f: { status?: string; agentId?: string; callId?: string; mine?: boolean } = {}) {
    const rs = await this.db.withTenantTx(ctx, (tx) => rows<EvalRow>(tx, sql`select * from qa_evaluation
      where ${f.status ? sql`status = ${f.status}` : sql`true`} and ${f.agentId ? sql`agent_id = ${f.agentId}` : sql`true`} and ${f.callId ? sql`call_id = ${f.callId}` : sql`true`}
      order by created_at desc limit 200`));
    return rs.filter((e) => this.visible(ctx, e) && (!f.mine || e.agent_id === ctx.memberId)).map(evalView);
  }

  async getEvaluation(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const e = await this.loadEval(tx, id);
      if (!this.visible(ctx, e)) throw notFound('Evaluation not found');
      const s = await this.scorecard(tx, e.scorecard_id);
      const disputes = await rows<{ id: string; status: string; reason: string; resolution_note: string | null; adjusted_score: string | null; created_at: string }>(tx, sql`select * from qa_dispute where evaluation_id = ${id} order by created_at`);
      return {
        ...evalView(e), scorecard: { id: s.id, name: s.name, passMark: Number(s.pass_mark), sections: s.sections }, result: scoreEvaluation(s.sections, e.answers),
        disputes: disputes.map((d) => ({ id: d.id, status: d.status, reason: d.reason, resolutionNote: d.resolution_note, adjustedScore: d.adjusted_score === null ? null : Number(d.adjusted_score), createdAt: toIso(d.created_at) })),
      };
    });
  }

  /** Validates answer values against their questions; unknown question ids are rejected. */
  private checkAnswers(sections: Section[], answers: Answers): void {
    const qs = new Map(sections.flatMap((s) => s.questions).map((q) => [q.id, q]));
    for (const [qid, v] of Object.entries(answers)) {
      const q = qs.get(qid);
      if (!q) throw unprocessable('Unknown question', [{ field: `answers.${qid}`, message: 'Not on this scorecard' }]);
      try { normalise(q, v); } catch (e) { throw unprocessable((e as Error).message, [{ field: `answers.${qid}`, message: (e as Error).message }]); }
    }
  }

  async updateEvaluation(ctx: RequestContext, id: string, patch: { answers?: Answers; feedback?: string | null; coachingNotes?: string | null; notes?: Record<string, string> }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const e = await this.loadEval(tx, id);
      if (!this.visible(ctx, e)) throw notFound('Evaluation not found');
      if (e.status !== 'DRAFT' && !this.canManage(ctx)) throw conflict('A submitted evaluation can only be changed by a QA manager');
      if (e.status !== 'DRAFT' && e.status !== 'SUBMITTED') throw conflict('This evaluation is locked while a dispute is open or after it was resolved');
      if (e.evaluator_id !== ctx.memberId && !this.canManage(ctx)) throw forbidden('Only the evaluator or a QA manager can edit this evaluation');
      const s = await this.scorecard(tx, e.scorecard_id);
      const answers = patch.answers ? { ...e.answers, ...patch.answers } : e.answers;
      if (patch.answers) this.checkAnswers(s.sections, patch.answers);
      const r = scoreEvaluation(s.sections, answers);
      const resubmit = e.status === 'SUBMITTED';
      const u = await row<EvalRow>(tx, sql`update qa_evaluation set answers = ${JSON.stringify(answers)}::jsonb, feedback = ${patch.feedback === undefined ? e.feedback : patch.feedback},
        coaching_notes = ${patch.coachingNotes === undefined ? e.coaching_notes : patch.coachingNotes}, notes = ${JSON.stringify(patch.notes ? { ...e.notes, ...patch.notes } : e.notes ?? {})}::jsonb,
        score = ${resubmit || e.status === 'DRAFT' ? r.score : e.score}, auto_failed = ${r.autoFailed}, passed = ${resubmit ? !r.autoFailed && r.score >= Number(s.pass_mark) : e.passed}, updated_at = now() where id = ${id} returning *`);
      return { ...evalView(u!), result: r };
    });
  }

  async submitEvaluation(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const e = await this.loadEval(tx, id);
      if (!this.visible(ctx, e)) throw notFound('Evaluation not found');
      if (e.evaluator_id !== ctx.memberId && !this.canManage(ctx)) throw forbidden('Only the evaluator or a QA manager can submit this evaluation');
      if (e.status !== 'DRAFT') throw conflict('Already submitted');
      const s = await this.scorecard(tx, e.scorecard_id);
      const r = scoreEvaluation(s.sections, e.answers);
      if (r.unanswered.length) throw unprocessable('Answer every question (mark it not applicable if it does not apply)', r.unanswered.map((q) => ({ field: `answers.${q}`, message: 'Unanswered' })));
      const passed = !r.autoFailed && r.score >= Number(s.pass_mark);
      const u = await row<EvalRow>(tx, sql`update qa_evaluation set status = 'SUBMITTED', score = ${r.score}, auto_failed = ${r.autoFailed}, passed = ${passed}, submitted_at = now(), updated_at = now() where id = ${id} returning *`);
      await this.outbox.emit(tx, ctx, { type: 'qa.evaluation_submitted', object: 'call', recordId: e.call_id, payload: { evaluationId: id, callId: e.call_id, agentId: e.agent_id, score: r.score, passed, autoFailed: r.autoFailed, aiGenerated: e.ai_generated, programmeId: e.programme_id } });
      return { ...evalView(u!), result: r };
    });
  }

  // ---- AI auto-scoring ------------------------------------------------------------------------------------------------

  /** Drafts an evaluation from the call transcript. It is marked AI-generated and stays a draft until a human submits it. */
  async aiScore(ctx: RequestContext, input: { callId: string; scorecardId: string }) {
    this.manage(ctx);
    const lines = await this.transcripts.get(ctx, input.callId);
    if (!lines.length) throw unprocessable('This call has no transcript to score');
    const call = await this.db.withTenantTx(ctx, (tx) => row<{ agent_id: string | null; programme_id: string | null }>(tx, sql`select agent_id, programme_id from call_record where id = ${input.callId}`));
    const sc = await this.db.withTenantTx(ctx, (tx) => this.scorecard(tx, input.scorecardId));
    const questions = sc.sections.flatMap((s) => s.questions);
    const transcript = lines.map((l) => `${l.speaker.toUpperCase()}: ${l.text}`).join('\n').slice(0, 24_000);
    const res = await this.gateway.complete({
      ctx, purpose: 'qa.autoscore', tier: 'smart',
      system: 'You are a contact-centre QA analyst. Score the AGENT in the transcript against each question. yesno questions: true or false. scale questions: an integer from 0 to max. Use null when the question does not apply or the transcript gives no evidence. Reply with JSON only: {"answers":{"<questionId>":value},"feedback":"<two sentences>"}.',
      messages: [{ role: 'user', content: `Questions:\n${questions.map((q) => `- ${q.id} (${q.type}${q.type === 'scale' ? `, max ${q.max}` : ''}): ${q.text}`).join('\n')}\n\nTranscript:\n${transcript}` }],
      responseSchema: { type: 'object', properties: { answers: { type: 'object' }, feedback: { type: 'string' } }, required: ['answers'] },
    });
    let parsed: { answers?: Record<string, unknown>; feedback?: unknown } = {};
    try { parsed = JSON.parse(res.text) as typeof parsed; } catch { /* a malformed reply leaves an empty draft for the human */ }
    const answers: Answers = {};
    for (const q of questions) {
      const v = parsed.answers?.[q.id] as AnswerValue | undefined;
      if (v === undefined) continue;
      try { normalise(q, v); answers[q.id] = v; } catch { /* ignore an answer the model got wrong */ }
    }
    const r = scoreEvaluation(sc.sections, answers);
    return this.db.withTenantTx(ctx, async (tx) => {
      const e = await row<EvalRow>(tx, sql`insert into qa_evaluation (tenant_id, programme_id, call_id, scorecard_id, evaluator_id, agent_id, answers, score, auto_failed, ai_generated, ai_model, feedback)
        values (${ctx.tenantId}, ${call?.programme_id ?? null}, ${input.callId}, ${input.scorecardId}, ${ctx.memberId}, ${call?.agent_id ?? null}, ${JSON.stringify(answers)}::jsonb, ${r.score}, ${r.autoFailed}, true, ${res.model},
                ${typeof parsed.feedback === 'string' ? parsed.feedback : null}) returning *`);
      return { ...evalView(e!), result: r };
    });
  }

  // ---- sampling rules -------------------------------------------------------------------------------------------------

  private ruleView = (r: RuleRow) => ({ id: r.id, name: r.name, programmeId: r.programme_id, scorecardId: r.scorecard_id, criteria: r.criteria, percent: Number(r.percent), perAgentMax: r.per_agent_max, evaluatorId: r.evaluator_id, active: r.active, lastRunAt: r.last_run_at ? toIso(r.last_run_at) : null });

  async listRules(ctx: RequestContext) {
    this.manage(ctx);
    return (await this.db.withTenantTx(ctx, (tx) => rows<RuleRow>(tx, sql`select * from qa_sampling_rule order by name`))).map(this.ruleView);
  }

  async createRule(ctx: RequestContext, input: { name: string; scorecardId: string; criteria?: SamplingCriteria; percent: number; perAgentMax?: number | null; evaluatorId?: string | null; programmeId?: string | null }) {
    this.manage(ctx);
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.scorecard(tx, input.scorecardId);
      const r = await row<RuleRow>(tx, sql`insert into qa_sampling_rule (tenant_id, programme_id, name, scorecard_id, criteria, percent, per_agent_max, evaluator_id)
        values (${ctx.tenantId}, ${input.programmeId ?? null}, ${input.name}, ${input.scorecardId}, ${JSON.stringify(input.criteria ?? {})}::jsonb, ${input.percent}, ${input.perAgentMax ?? null}, ${input.evaluatorId ?? null}) returning *`);
      return this.ruleView(r!);
    });
  }

  async deleteRule(ctx: RequestContext, id: string): Promise<void> {
    this.manage(ctx);
    if (!(await this.db.withTenantTx(ctx, (tx) => rows(tx, sql`delete from qa_sampling_rule where id = ${id} returning id`))).length) throw notFound('Rule not found');
  }

  /** Draws a random sample of eligible, not-yet-evaluated calls and creates draft evaluations. `seed` makes the draw repeatable. */
  async runRule(ctx: RequestContext, id: string, seed = Date.now()) {
    this.manage(ctx);
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<RuleRow>(tx, sql`select * from qa_sampling_rule where id = ${id} for update`);
      if (!r) throw notFound('Rule not found');
      if (!r.active) throw conflict('This rule is switched off');
      const c = r.criteria;
      const since = new Date(Date.now() - (c.sinceHours ?? 24) * 3_600_000).toISOString();
      const eligible = await rows<{ id: string; agent_id: string | null; programme_id: string | null }>(tx, sql`select cr.id, cr.agent_id, cr.programme_id from call_record cr
        where cr.deleted_at is null and cr.status = 'ENDED' and cr.ended_at >= ${since}
          and (${r.programme_id}::uuid is null or cr.programme_id = ${r.programme_id}::uuid)
          and (${c.campaign ?? null}::text is null or cr.campaign = ${c.campaign ?? null})
          and (${c.direction ?? null}::text is null or cr.direction = ${c.direction ?? null})
          and (${c.minDurationSeconds ?? null}::int is null or cr.duration_seconds >= ${c.minDurationSeconds ?? null})
          and (${c.dispositionCode ?? null}::text is null or cr.disposition_code = ${c.dispositionCode ?? null})
          and not exists (select 1 from qa_evaluation e where e.call_id = cr.id and e.scorecard_id = ${r.scorecard_id})`);
      const picked = sample(eligible.map((e) => ({ id: e.id, agentId: e.agent_id, programmeId: e.programme_id })), Number(r.percent), r.per_agent_max, seededRandom(seed));
      for (const p of picked) {
        await tx.execute(sql`insert into qa_evaluation (tenant_id, programme_id, call_id, scorecard_id, evaluator_id, agent_id)
          values (${ctx.tenantId}, ${p.programmeId}, ${p.id}, ${r.scorecard_id}, ${r.evaluator_id}, ${p.agentId})`);
        await tx.execute(sql`insert into qa_call_flag (tenant_id, programme_id, call_id, kind, severity, source) values (${ctx.tenantId}, ${p.programmeId}, ${p.id}, 'random_sample', 'info', 'sampling') on conflict (call_id, kind) do nothing`);
      }
      await tx.execute(sql`update qa_sampling_rule set last_run_at = now() where id = ${id}`);
      return { eligible: eligible.length, created: picked.length, callIds: picked.map((p) => p.id) };
    });
  }

  /** Worker entry: runs every active rule that has not run in the last 24 hours. */
  async runDueRules(tenantId: string, ctx: RequestContext): Promise<number> {
    const due = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string }>(tx, sql`select id from qa_sampling_rule where active and (last_run_at is null or last_run_at < now() - interval '24 hours')`));
    let n = 0;
    for (const d of due) n += (await this.runRule(ctx, d.id).catch(() => ({ created: 0 }))).created;
    void tenantId;
    return n;
  }

  // ---- calibration ----------------------------------------------------------------------------------------------------

  async createCalibration(ctx: RequestContext, input: { name: string; scorecardId: string; callId: string; evaluatorIds: string[]; programmeId?: string | null }) {
    this.manage(ctx);
    if (new Set(input.evaluatorIds).size < 2) throw badRequest('A calibration session needs at least two evaluators');
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.scorecard(tx, input.scorecardId);
      const call = await row<{ id: string; agent_id: string | null; programme_id: string | null }>(tx, sql`select id, agent_id, programme_id from call_record where id = ${input.callId} and deleted_at is null`);
      if (!call) throw notFound('Call not found');
      const cal = await row<{ id: string }>(tx, sql`insert into qa_calibration (tenant_id, programme_id, name, scorecard_id, call_id, evaluator_ids)
        values (${ctx.tenantId}, ${call.programme_id}, ${input.name}, ${input.scorecardId}, ${input.callId}, array(select jsonb_array_elements_text(${JSON.stringify(input.evaluatorIds)}::jsonb)::uuid)) returning id`);
      for (const ev of input.evaluatorIds) {
        await tx.execute(sql`insert into qa_evaluation (tenant_id, programme_id, call_id, scorecard_id, evaluator_id, agent_id, calibration_id)
          values (${ctx.tenantId}, ${call.programme_id}, ${call.id}, ${input.scorecardId}, ${ev}, ${call.agent_id}, ${cal!.id})`);
      }
      return { id: cal!.id };
    });
  }

  async calibration(ctx: RequestContext, id: string) {
    this.manage(ctx);
    return this.db.withTenantTx(ctx, async (tx) => {
      const cal = await row<{ id: string; name: string; scorecard_id: string; call_id: string; status: string }>(tx, sql`select * from qa_calibration where id = ${id}`);
      if (!cal) throw notFound('Calibration session not found');
      const s = await this.scorecard(tx, cal.scorecard_id);
      const evs = await rows<EvalRow>(tx, sql`select * from qa_evaluation where calibration_id = ${id} order by created_at`);
      const submitted = evs.filter((e) => e.status !== 'DRAFT');
      return {
        id: cal.id, name: cal.name, callId: cal.call_id, status: cal.status, scorecardId: cal.scorecard_id,
        evaluations: evs.map((e) => ({ id: e.id, evaluatorId: e.evaluator_id, status: e.status, score: e.score === null ? null : Number(e.score) })),
        report: calibrationReport(s.sections, submitted.map((e) => ({ evaluatorId: e.evaluator_id, score: Number(e.score ?? 0), answers: e.answers }))),
        pending: evs.length - submitted.length,
      };
    });
  }

  async closeCalibration(ctx: RequestContext, id: string) {
    this.manage(ctx);
    const r = await this.db.withTenantTx(ctx, (tx) => rows(tx, sql`update qa_calibration set status = 'CLOSED', closed_at = now() where id = ${id} and status = 'OPEN' returning id`));
    if (!r.length) throw notFound('Open calibration session not found');
    return { id, status: 'CLOSED' };
  }

  // ---- disputes -------------------------------------------------------------------------------------------------------

  /** The evaluated agent contests a submitted evaluation. */
  async dispute(ctx: RequestContext, evaluationId: string, reason: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const e = await this.loadEval(tx, evaluationId);
      if (!ctx.memberId || e.agent_id !== ctx.memberId) throw notFound('Evaluation not found');
      if (e.status !== 'SUBMITTED') throw conflict(e.status === 'DISPUTED' ? 'This evaluation is already disputed' : 'Only a submitted evaluation can be disputed');
      const d = await row<{ id: string }>(tx, sql`insert into qa_dispute (tenant_id, evaluation_id, raised_by, reason) values (${ctx.tenantId}, ${evaluationId}, ${ctx.memberId}, ${reason}) returning id`);
      await tx.execute(sql`update qa_evaluation set status = 'DISPUTED', updated_at = now() where id = ${evaluationId}`);
      await this.outbox.emit(tx, ctx, { type: 'qa.dispute_raised', object: 'call', recordId: e.call_id, payload: { disputeId: d!.id, evaluationId, callId: e.call_id, agentId: e.agent_id, programmeId: e.programme_id } });
      return { id: d!.id, status: 'OPEN' };
    });
  }

  async listDisputes(ctx: RequestContext, status?: string) {
    this.permissions.assertFlag(ctx, PermissionFlag.QA_DISPUTE_REVIEW);
    const rs = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; evaluation_id: string; raised_by: string | null; reason: string; status: string; resolution_note: string | null; adjusted_score: string | null; created_at: string; score: string | null }>(tx, sql`
      select d.*, e.score from qa_dispute d join qa_evaluation e on e.id = d.evaluation_id ${status ? sql`where d.status = ${status}` : sql``} order by d.created_at desc limit 200`));
    return rs.map((d) => ({ id: d.id, evaluationId: d.evaluation_id, raisedBy: d.raised_by, reason: d.reason, status: d.status, resolutionNote: d.resolution_note, adjustedScore: d.adjusted_score === null ? null : Number(d.adjusted_score), score: d.score === null ? null : Number(d.score), createdAt: toIso(d.created_at) }));
  }

  /** A reviewer upholds (optionally re-scoring) or rejects a dispute. A reviewer cannot rule on a dispute against their own evaluation. */
  async resolveDispute(ctx: RequestContext, disputeId: string, input: { decision: 'uphold' | 'reject'; note: string; adjustedScore?: number }) {
    this.permissions.assertFlag(ctx, PermissionFlag.QA_DISPUTE_REVIEW);
    return this.db.withTenantTx(ctx, async (tx) => {
      const d = await row<{ id: string; evaluation_id: string; status: string }>(tx, sql`select id, evaluation_id, status from qa_dispute where id = ${disputeId} for update`);
      if (!d) throw notFound('Dispute not found');
      if (d.status !== 'OPEN') throw conflict('This dispute is already resolved');
      const e = await this.loadEval(tx, d.evaluation_id);
      if (e.evaluator_id && e.evaluator_id === ctx.memberId) throw forbidden('You cannot rule on a dispute against your own evaluation');
      const s = await this.scorecard(tx, e.scorecard_id);
      const adjusted = input.decision === 'uphold' ? input.adjustedScore ?? null : null;
      if (adjusted !== null && (adjusted < 0 || adjusted > 100)) throw unprocessable('Adjusted score must be 0 to 100');
      await tx.execute(sql`update qa_dispute set status = ${input.decision === 'uphold' ? 'UPHELD' : 'REJECTED'}, resolution_note = ${input.note}, adjusted_score = ${adjusted}, resolved_by = ${ctx.memberId}, resolved_at = now() where id = ${disputeId}`);
      await tx.execute(sql`update qa_evaluation set status = 'RESOLVED', score = ${adjusted ?? e.score}, passed = ${adjusted === null ? e.passed : !e.auto_failed && adjusted >= Number(s.pass_mark)}, updated_at = now() where id = ${e.id}`);
      await this.outbox.emit(tx, ctx, { type: 'qa.dispute_resolved', object: 'call', recordId: e.call_id, payload: { disputeId, evaluationId: e.id, decision: input.decision, adjustedScore: adjusted, callId: e.call_id, agentId: e.agent_id, programmeId: e.programme_id } });
      return { id: disputeId, status: input.decision === 'uphold' ? 'UPHELD' : 'REJECTED', adjustedScore: adjusted };
    });
  }
}
