import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { evaluateFilter, type Filter } from '@kasuwa/shared';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { notFound, parse } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { SCORING_PORT, noScoreFallback, type ScoringPort } from './ports';

export const ScoringRuleInput = z.object({
  name: z.string().min(1).max(120),
  kind: z.enum(['demographic', 'engagement']),
  objectType: z.string().default('person'),
  /** demographic: filter DSL over the contact record. */
  condition: z.record(z.string(), z.unknown()).default({}),
  /** engagement: one of email_opened, email_clicked, form_submitted, page_visited, event_registered. */
  eventType: z.string().optional(),
  points: z.number().int().min(-1000).max(1000),
  maxOccurrences: z.number().int().min(1).max(1000).optional(),
  isActive: z.boolean().default(true),
}).superRefine((v, ctx) => {
  if (v.kind === 'engagement' && !v.eventType) ctx.addIssue({ code: 'custom', path: ['eventType'], message: 'Engagement rules need an event type' });
});

export const ScoringConfigInput = z.object({
  decayHalfLifeDays: z.number().int().min(1).max(3650).optional(),
  grades: z.array(z.object({ grade: z.string().min(1).max(4), min: z.number().int() })).min(1).max(10).optional(),
});

export type Grade = { grade: string; min: number };
export type ScoreBreakdownItem = { rule: string; kind: string; points: number; detail?: string };

/** Weight of an event `ageDays` old when points halve every `halfLifeDays`. */
export const decayWeight = (ageDays: number, halfLifeDays: number): number => (halfLifeDays <= 0 ? 1 : Math.pow(0.5, Math.max(0, ageDays) / halfLifeDays));

/** Highest grade whose threshold the score meets (grades may arrive in any order). */
export function gradeFor(score: number, grades: Grade[]): string | null {
  const sorted = [...grades].sort((a, b) => b.min - a.min);
  return sorted.find((g) => score >= g.min)?.grade ?? null;
}

type RuleRow = { id: string; name: string; kind: 'demographic' | 'engagement'; condition: Record<string, unknown>; event_type: string | null; points: number; max_occurrences: number | null };

@Injectable()
export class ScoringService {
  constructor(private readonly db: DbService, private readonly records: RecordsService, @Optional() @Inject(SCORING_PORT) private readonly aiPort?: ScoringPort) {}

  private get ai(): ScoringPort {
    return this.aiPort ?? noScoreFallback;
  }

  // ---- rules ------------------------------------------------------------------------------------------------
  listRules(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, name, kind, object_type as "objectType", condition, event_type as "eventType", points, max_occurrences as "maxOccurrences", is_active as "isActive" from scoring_rule where tenant_id = ${ctx.tenantId} order by created_at`));
  }

  async createRule(ctx: RequestContext, body: unknown) {
    const b = parse(ScoringRuleInput, body);
    return this.db.withTenantTx(ctx, async (tx) => (await row<{ id: string }>(tx, sql`insert into scoring_rule (tenant_id, name, kind, object_type, condition, event_type, points, max_occurrences, is_active)
      values (${ctx.tenantId}, ${b.name}, ${b.kind}, ${b.objectType}, ${JSON.stringify(b.condition)}::jsonb, ${b.eventType ?? null}, ${b.points}, ${b.maxOccurrences ?? null}, ${b.isActive}) returning id`))!);
  }

  async updateRule(ctx: RequestContext, id: string, body: unknown) {
    const b = parse(ScoringRuleInput, body);
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`update scoring_rule set name = ${b.name}, kind = ${b.kind}, object_type = ${b.objectType}, condition = ${JSON.stringify(b.condition)}::jsonb, event_type = ${b.eventType ?? null}, points = ${b.points}, max_occurrences = ${b.maxOccurrences ?? null}, is_active = ${b.isActive} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      if (!r.rowCount) throw notFound('Rule not found');
    });
  }

  async deleteRule(ctx: RequestContext, id: string) {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from scoring_rule where id = ${id} and tenant_id = ${ctx.tenantId}`);
      if (!r.rowCount) throw notFound('Rule not found');
    });
  }

  async config(ctx: RequestContext): Promise<{ decayHalfLifeDays: number; grades: Grade[] }> {
    return this.db.withTenantTx(ctx, (tx) => this.configTx(tx, ctx.tenantId));
  }

  private async configTx(tx: Tx, tenantId: string): Promise<{ decayHalfLifeDays: number; grades: Grade[] }> {
    const c = await row<{ decay_half_life_days: number; grades: Grade[] }>(tx, sql`select decay_half_life_days, grades from scoring_config where tenant_id = ${tenantId}`);
    return { decayHalfLifeDays: c?.decay_half_life_days ?? 30, grades: c?.grades ?? [{ grade: 'A', min: 80 }, { grade: 'B', min: 50 }, { grade: 'C', min: 20 }, { grade: 'D', min: 0 }] };
  }

  async setConfig(ctx: RequestContext, body: unknown) {
    const b = parse(ScoringConfigInput, body);
    await this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.configTx(tx, ctx.tenantId);
      await tx.execute(sql`insert into scoring_config (tenant_id, decay_half_life_days, grades) values (${ctx.tenantId}, ${b.decayHalfLifeDays ?? cur.decayHalfLifeDays}, ${JSON.stringify(b.grades ?? cur.grades)}::jsonb)
        on conflict (tenant_id) do update set decay_half_life_days = excluded.decay_half_life_days, grades = excluded.grades, updated_at = now()`);
    });
    return this.config(ctx);
  }

  // ---- computation ------------------------------------------------------------------------------------------
  /** Pure scoring over already-loaded inputs (unit-tested). */
  static compute(rules: RuleRow[], person: unknown, activity: { kind: string; ageDays: number }[], halfLifeDays: number, grades: Grade[], now = new Date()): { score: number; grade: string | null; breakdown: ScoreBreakdownItem[] } {
    const breakdown: ScoreBreakdownItem[] = [];
    for (const r of rules) {
      if (r.kind === 'demographic') {
        if (evaluateFilter(r.condition as Filter, person, now)) breakdown.push({ rule: r.name, kind: 'demographic', points: r.points });
      } else {
        const events = activity.filter((a) => a.kind === r.event_type).sort((a, b) => a.ageDays - b.ageDays).slice(0, r.max_occurrences ?? 1000);
        if (!events.length) continue;
        const pts = events.reduce((sum, e) => sum + r.points * decayWeight(e.ageDays, halfLifeDays), 0);
        breakdown.push({ rule: r.name, kind: 'engagement', points: Math.round(pts * 100) / 100, detail: `${events.length} x ${r.event_type}` });
      }
    }
    const score = Math.max(0, Math.round(breakdown.reduce((s, b) => s + b.points, 0)));
    return { score, grade: gradeFor(score, grades), breakdown };
  }

  async recomputePerson(tenantId: string, personId: string): Promise<{ score: number; grade: string | null }> {
    const ctx = systemContext(tenantId);
    return this.db.withTenantTx(ctx, async (tx) => {
      const rules = await rows<RuleRow>(tx, sql`select id, name, kind, condition, event_type, points, max_occurrences from scoring_rule where tenant_id = ${tenantId} and is_active and object_type = 'person'`);
      if (!rules.length) return { score: 0, grade: null };
      const person = await this.records.get(tx, ctx, 'person', personId).catch(() => null);
      if (!person) return { score: 0, grade: null };
      const cfg = await this.configTx(tx, tenantId);
      const act = await rows<{ kind: string; age_days: string }>(tx, sql`select kind, (extract(epoch from (now() - occurred_at)) / 86400)::text as age_days from marketing_activity where tenant_id = ${tenantId} and person_id = ${personId} and occurred_at > now() - interval '365 days'`);
      const res = ScoringService.compute(rules, person, act.map((a) => ({ kind: a.kind, ageDays: Number(a.age_days) })), cfg.decayHalfLifeDays, cfg.grades);
      await tx.execute(sql`insert into lead_score (tenant_id, person_id, score, grade, breakdown, computed_at) values (${tenantId}, ${personId}, ${res.score}, ${res.grade}, ${JSON.stringify(res.breakdown)}::jsonb, now())
        on conflict (tenant_id, person_id) do update set score = excluded.score, grade = excluded.grade, breakdown = excluded.breakdown, computed_at = now()`);
      return { score: res.score, grade: res.grade };
    });
  }

  /** Cron: scores everyone with recent activity, plus anyone never scored. Decay makes old scores drift, so it also refreshes stale rows. */
  async recomputeDue(tenantId: string, limit = 500): Promise<number> {
    const ids = await this.db.withTenantTx(systemContext(tenantId), (tx) =>
      rows<{ id: string }>(tx, sql`select p.id from person p left join lead_score s on s.person_id = p.id where p.tenant_id = ${tenantId} and p.deleted_at is null
        and (s.person_id is null or s.computed_at < now() - interval '1 day' or exists (select 1 from marketing_activity a where a.person_id = p.id and a.occurred_at > s.computed_at)) limit ${limit}`),
    );
    for (const p of ids) await this.recomputePerson(tenantId, p.id).catch(() => undefined);
    return ids.length;
  }

  /** Rule score plus the AI score when W4-7 is bound. Both are kept side by side. */
  async scoreOf(ctx: RequestContext, personId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from person where id = ${personId} and deleted_at is null`))) throw notFound('Contact not found');
      const s = await row<{ score: number; grade: string | null; breakdown: ScoreBreakdownItem[]; computed_at: string }>(tx, sql`select score, grade, breakdown, computed_at from lead_score where tenant_id = ${ctx.tenantId} and person_id = ${personId}`);
      const ai = await this.ai.getScore(tx, ctx.tenantId, 'person', personId);
      return { rule: s ? { score: s.score, grade: s.grade, breakdown: s.breakdown, computedAt: s.computed_at } : null, ai };
    });
  }
}
