import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest, notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { AiGateway } from '../ai/gateway/gateway.service';
import { iterateRecords, RECORDS_GATEWAY, type RecordRow, type RecordsGateway } from '../common/records-gateway';
import type { ScoreSummary, ScoringPort } from './ports';
import {
  DEFAULT_THRESHOLDS, featureCatalogue, KIND_OF_OBJECT, MODEL_VERSION, nextBestActions, plainExplanation, scoreRecord,
  type Action, type GradeThresholds, type Reason, type ScoreKind, type Weights,
} from './scoring.logic';

export type StoredScore = ScoreSummary & { reasons: Reason[]; explanation: string | null; modelVersion: string };

const COLS = sql`object, record_id as "recordId", kind, score, grade, reasons, explanation, model_version as "modelVersion", to_char(computed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "computedAt"`;

@Injectable()
export class ScoringService implements ScoringPort {
  private readonly log = new Logger('ScoringService');

  constructor(
    private readonly db: DbService,
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
    @Optional() private readonly ai?: AiGateway,
  ) {}

  private kindOf(object: string): ScoreKind {
    const k = KIND_OF_OBJECT[object];
    if (!k) throw badRequest(`Objects of type "${object}" cannot be scored`);
    return k;
  }

  /** The record, only if the caller can read it. */
  private async readable(ctx: RequestContext, object: string, id: string): Promise<RecordRow> {
    const page = await this.gateway.query(ctx, object, { filter: { id: { eq: id } } as Filter, limit: 1 });
    const r = page.rows[0];
    if (!r) throw notFound('Record not found');
    return r;
  }

  async getConfig(ctx: RequestContext, object: string): Promise<{ weights: Weights; gradeThresholds: GradeThresholds; features: ReturnType<typeof featureCatalogue> }> {
    const kind = this.kindOf(object);
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ weights: Weights; thresholds: GradeThresholds }>(tx, sql`select weights, grade_thresholds as thresholds from score_config where object = ${object}`));
    return { weights: r?.weights ?? {}, gradeThresholds: r?.thresholds ?? DEFAULT_THRESHOLDS, features: featureCatalogue(kind) };
  }

  async setConfig(ctx: RequestContext, object: string, weights: Weights, thresholds?: GradeThresholds): Promise<void> {
    const kind = this.kindOf(object);
    const known = new Set(featureCatalogue(kind).map((f) => f.key));
    const bad = Object.keys(weights).filter((k) => !known.has(k));
    if (bad.length) throw badRequest(`Unknown scoring features: ${bad.join(', ')}`);
    if (thresholds && !(thresholds.A > thresholds.B && thresholds.B > thresholds.C)) throw badRequest('Grade thresholds must satisfy A > B > C');
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`insert into score_config (tenant_id, object, weights, grade_thresholds)
        values (${ctx.tenantId}, ${object}, ${JSON.stringify(weights)}::jsonb, ${JSON.stringify(thresholds ?? DEFAULT_THRESHOLDS)}::jsonb)
        on conflict (tenant_id, object) do update set weights = excluded.weights, grade_thresholds = excluded.grade_thresholds, updated_at = now()`);
    });
  }

  private async persist(ctx: RequestContext, object: string, id: string, kind: ScoreKind, s: { score: number; grade: string; reasons: Reason[] }, explanation: string | null): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`insert into record_score (tenant_id, object, record_id, kind, score, grade, reasons, explanation, model_version)
        values (${ctx.tenantId}, ${object}, ${id}, ${kind}, ${s.score}, ${s.grade}, ${JSON.stringify(s.reasons)}::jsonb, ${explanation}, ${MODEL_VERSION})
        on conflict (tenant_id, object, record_id) do update set score = excluded.score, grade = excluded.grade, reasons = excluded.reasons,
          explanation = excluded.explanation, model_version = excluded.model_version, computed_at = now()`);
    });
  }

  /** LLM-written explanation grounded on the computed reasons; falls back to deterministic text when AI is off or limited. */
  private async explain(ctx: RequestContext, kind: ScoreKind, s: { score: number; grade: string; reasons: Reason[] }): Promise<string> {
    const fallback = plainExplanation(kind, s);
    if (!this.ai) return fallback;
    try {
      const facts = s.reasons.map((r) => `${r.label}: ${r.direction} (${r.points} points)`).join('; ');
      const res = await this.ai.complete({
        ctx, purpose: 'revenue.score_explanation', tier: 'fast', maxTokens: 220,
        system: 'You explain CRM scores to sales reps in two short sentences. Use only the facts given. Do not invent numbers.',
        messages: [{ role: 'user', content: `Kind: ${kind}. Score ${s.score}/100, grade ${s.grade}. Factors: ${facts}` }],
      });
      const text = res.text.trim();
      return text || fallback;
    } catch (e) {
      this.log.debug(`score explanation fell back: ${(e as Error).message}`);
      return fallback;
    }
  }

  /** Score one record now (needs read access to it), store the result and explanation. */
  async compute(ctx: RequestContext, object: string, id: string, opts: { explain?: boolean } = {}): Promise<StoredScore> {
    const kind = this.kindOf(object);
    const rec = await this.readable(ctx, object, id);
    const cfg = await this.getConfig(ctx, object);
    const s = scoreRecord(kind, rec, cfg.weights, cfg.gradeThresholds);
    const explanation = opts.explain === false ? plainExplanation(kind, s) : await this.explain(ctx, kind, s);
    await this.persist(ctx, object, id, kind, s, explanation);
    return (await this.stored(ctx, object, id))!;
  }

  private stored(ctx: RequestContext, object: string, id: string): Promise<StoredScore | undefined> {
    return this.db.withTenantTx(ctx, (tx) => row<StoredScore>(tx, sql`select ${COLS} from record_score where object = ${object} and record_id = ${id}`));
  }

  /** The stored score of a record, or null; the record must be readable by the caller. */
  async get(ctx: RequestContext, object: string, id: string): Promise<StoredScore | null> {
    this.kindOf(object);
    await this.readable(ctx, object, id);
    return (await this.stored(ctx, object, id)) ?? null;
  }

  /** SCORING_PORT. */
  async getScore(ctx: RequestContext, object: string, id: string): Promise<ScoreSummary | null> {
    if (!KIND_OF_OBJECT[object]) return null;
    try {
      const s = await this.get(ctx, object, id);
      return s && { object: s.object, recordId: s.recordId, kind: s.kind, score: s.score, grade: s.grade, computedAt: s.computedAt };
    } catch {
      return null; // a record the caller cannot read has no visible score
    }
  }

  /** Scores every readable record of an object (baseline explanation only: no LLM call per record). */
  async rescoreAll(ctx: RequestContext, object: string): Promise<{ scored: number }> {
    const kind = this.kindOf(object);
    const cfg = await this.getConfig(ctx, object);
    let scored = 0;
    for await (const page of iterateRecords(this.gateway, ctx, object, {})) {
      for (const rec of page) {
        const s = scoreRecord(kind, rec, cfg.weights, cfg.gradeThresholds);
        await this.persist(ctx, object, rec.id, kind, s, plainExplanation(kind, s));
        scored++;
      }
    }
    return { scored };
  }

  /** Highest-scoring records the caller can read. */
  async top(ctx: RequestContext, object: string, limit = 20): Promise<(StoredScore & { record: Record<string, unknown> })[]> {
    this.kindOf(object);
    const cand = await this.db.withTenantTx(ctx, (tx) => rows<StoredScore>(tx, sql`select ${COLS} from record_score where object = ${object} order by score desc, computed_at desc limit ${Math.min(limit * 5, 500)}`));
    if (!cand.length) return [];
    const page = await this.gateway.query(ctx, object, { filter: { id: { in: cand.map((c) => c.recordId) } } as Filter, limit: cand.length });
    const byId = new Map(page.rows.map((r) => [r.id, r]));
    return cand.filter((c) => byId.has(c.recordId)).slice(0, limit).map((c) => ({ ...c, record: byId.get(c.recordId)! }));
  }

  /** Suggestions for the record page. Scores on the fly when no stored score exists. */
  async suggestions(ctx: RequestContext, object: string, id: string): Promise<{ score: StoredScore | null; actions: Action[] }> {
    const kind = this.kindOf(object);
    const rec = await this.readable(ctx, object, id);
    let score = await this.stored(ctx, object, id);
    if (!score) score = await this.compute(ctx, object, id, { explain: false });
    return { score: score ?? null, actions: nextBestActions(kind, rec, score ? { score: score.score, grade: score.grade, reasons: score.reasons } : null) };
  }
}
