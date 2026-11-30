import { pgArray } from './pg';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound, parse } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import { OPPORTUNITY_STAGES, READONLY_SYSTEM_FIELDS } from '../../core/metadata/standard-objects';
import type { RequestContext } from '../../core/request-context/request-context';
import { addTo, isMoney, weigh } from './money';

export const StageInput = z.object({
  key: z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/, 'Use UPPER_SNAKE_CASE, e.g. PROPOSAL_SENT'),
  name: z.string().min(1).max(100),
  probability: z.number().min(0).max(100).default(0),
  type: z.enum(['OPEN', 'WON', 'LOST']).default('OPEN'),
  rotAfterDays: z.number().int().min(1).max(3650).nullable().optional(),
  color: z.string().max(32).optional(),
  checklist: z.array(z.object({ id: z.string().min(1).max(60), label: z.string().min(1).max(200) })).max(30).optional(),
  tips: z.string().max(4000).nullable().optional(),
  /** Deal field API names that must be filled before a deal may enter this stage. */
  requiredFields: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/).max(64)).max(40).optional(),
});
export type StageInputT = z.infer<typeof StageInput>;

const Stages = z.array(StageInput).min(2).max(30).superRefine((stages, c) => {
  const seen = new Set<string>();
  stages.forEach((s, i) => {
    if (seen.has(s.key)) c.addIssue({ code: 'custom', path: [i, 'key'], message: `Duplicate stage key ${s.key}` });
    seen.add(s.key);
  });
  if (!stages.some((s) => s.type === 'OPEN')) c.addIssue({ code: 'custom', message: 'A pipeline needs at least one open stage' });
});

export const PipelineInput = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(1000).nullable().optional(),
  objectApiName: z.string().default('opportunity'),
  isDefault: z.boolean().optional(),
  blueprintId: z.string().uuid().nullable().optional(),
  stages: Stages,
});
export const PipelineUpdate = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  blueprintId: z.string().uuid().nullable().optional(),
});

export type Stage = {
  id: string; pipelineId: string; key: string; name: string; probability: number; type: 'OPEN' | 'WON' | 'LOST';
  rotAfterDays: number | null; color: string | null; checklist: { id: string; label: string }[]; tips: string | null; position: number; requiredFields: string[];
};
export type Pipeline = {
  id: string; name: string; description: string | null; objectApiName: string; isDefault: boolean; isActive: boolean; blueprintId: string | null; stages: Stage[];
};

type StageRow = {
  id: string; pipeline_id: string; stage_key: string; name: string; probability: string; stage_type: Stage['type']; rot_after_days: number | null;
  color: string | null; checklist: Stage['checklist'] | null; tips: string | null; position: number; required_fields: string[] | null;
};
type PipelineRow = { id: string; name: string; description: string | null; object_api_name: string; is_default: boolean; is_active: boolean; blueprint_id: string | null };

const toStage = (r: StageRow): Stage => ({
  id: r.id, pipelineId: r.pipeline_id, key: r.stage_key, name: r.name, probability: Number(r.probability), type: r.stage_type,
  rotAfterDays: r.rot_after_days, color: r.color, checklist: r.checklist ?? [], tips: r.tips, position: r.position, requiredFields: r.required_fields ?? [],
});

/** Rot thresholds the seeded default pipeline ships with (days a deal may sit in an open stage). */
const DEFAULT_ROT: Record<string, number> = { QUALIFICATION: 14, DISCOVERY: 14, PROPOSAL: 21, NEGOTIATION: 14 };

@Injectable()
export class PipelinesService {
  constructor(private readonly db: DbService, private readonly metadata: MetadataService) {}

  /** The tenant's default opportunity pipeline is created on first use from the built-in stages. */
  async ensureDefault(tx: Tx, ctx: Pick<RequestContext, 'tenantId'>): Promise<string> {
    const existing = await row<{ id: string }>(tx, sql`select id from pipeline where object_api_name = 'opportunity' and deleted_at is null order by is_default desc, created_at limit 1`);
    if (existing) return existing.id;
    const p = await row<{ id: string }>(tx, sql`insert into pipeline (tenant_id, name, object_api_name, is_default, is_active, description)
      values (${ctx.tenantId}, 'Sales pipeline', 'opportunity', true, true, 'Default deal pipeline') returning id`);
    for (const s of OPPORTUNITY_STAGES) {
      const type = s.value === 'WON' ? 'WON' : s.value === 'LOST' ? 'LOST' : 'OPEN';
      await tx.execute(sql`insert into pipeline_stage (tenant_id, pipeline_id, stage_key, name, probability, stage_type, rot_after_days, color, position)
        values (${ctx.tenantId}, ${p!.id}, ${s.value}, ${s.label}, ${s.probability ?? 0}, ${type}, ${DEFAULT_ROT[s.value] ?? null}, ${s.color ?? null}, ${s.position ?? 0})`);
    }
    return p!.id;
  }

  async defaultPipelineId(tx: Tx, objectApiName = 'opportunity'): Promise<string | null> {
    const r = await row<{ id: string }>(tx, sql`select id from pipeline where object_api_name = ${objectApiName} and is_active and deleted_at is null
      order by is_default desc, created_at limit 1`);
    return r?.id ?? null;
  }

  async stagesOf(tx: Tx, pipelineId: string): Promise<Stage[]> {
    const r = await rows<StageRow>(tx, sql`select * from pipeline_stage where pipeline_id = ${pipelineId} and deleted_at is null order by position, created_at`);
    return r.map(toStage);
  }

  private async load(tx: Tx, where: ReturnType<typeof sql>): Promise<Pipeline[]> {
    const ps = await rows<PipelineRow>(tx, sql`select id, name, description, object_api_name, is_default, is_active, blueprint_id from pipeline
      where deleted_at is null and ${where} order by is_default desc, created_at`);
    if (!ps.length) return [];
    const st = await rows<StageRow>(tx, sql`select * from pipeline_stage where deleted_at is null and pipeline_id in (${sql.join(ps.map((p) => sql`${p.id}::uuid`), sql`, `)}) order by position, created_at`);
    return ps.map((p) => ({
      id: p.id, name: p.name, description: p.description, objectApiName: p.object_api_name, isDefault: p.is_default, isActive: p.is_active,
      blueprintId: p.blueprint_id, stages: st.filter((s) => s.pipeline_id === p.id).map(toStage),
    }));
  }

  async list(ctx: RequestContext, opts: { objectApiName?: string; includeInactive?: boolean } = {}): Promise<Pipeline[]> {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.ensureDefault(tx, ctx);
      return this.load(tx, sql`object_api_name = ${opts.objectApiName ?? 'opportunity'} ${opts.includeInactive ? sql`` : sql`and is_active`}`);
    });
  }

  async get(ctx: RequestContext, id: string): Promise<Pipeline> {
    const p = await this.db.withTenantTx(ctx, (tx) => this.load(tx, sql`id = ${id}::uuid`));
    if (!p[0]) throw notFound('Pipeline not found');
    return p[0];
  }

  async create(ctx: RequestContext, raw: unknown): Promise<Pipeline> {
    const input = parse(PipelineInput, raw);
    if (input.objectApiName !== 'opportunity') throw badRequest('Only deal pipelines are supported', [{ field: 'objectApiName', message: 'Must be "opportunity"' }]);
    const id = await this.db.withTenantTx(ctx, async (tx) => {
      await this.ensureDefault(tx, ctx);
      if (input.isDefault) await tx.execute(sql`update pipeline set is_default = false where object_api_name = ${input.objectApiName}`);
      const p = await row<{ id: string }>(tx, sql`insert into pipeline (tenant_id, name, description, object_api_name, is_default, blueprint_id)
        values (${ctx.tenantId}, ${input.name}, ${input.description ?? null}, ${input.objectApiName}, ${input.isDefault ?? false}, ${input.blueprintId ?? null}) returning id`);
      await this.insertStages(tx, ctx, p!.id, input.stages);
      return p!.id;
    });
    await this.syncStageOptions(ctx);
    return this.get(ctx, id);
  }

  async update(ctx: RequestContext, id: string, raw: unknown): Promise<Pipeline> {
    const input = parse(PipelineUpdate, raw);
    await this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<{ is_default: boolean; object_api_name: string }>(tx, sql`select is_default, object_api_name from pipeline where id = ${id}::uuid and deleted_at is null for update`);
      if (!cur) throw notFound('Pipeline not found');
      if (input.isActive === false && (cur.is_default || input.isDefault)) throw conflict('The default pipeline cannot be deactivated');
      if (input.isDefault) await tx.execute(sql`update pipeline set is_default = false where object_api_name = ${cur.object_api_name} and id <> ${id}::uuid`);
      await tx.execute(sql`update pipeline set
        name = coalesce(${input.name ?? null}, name),
        description = case when ${input.description !== undefined} then ${input.description ?? null} else description end,
        blueprint_id = case when ${input.blueprintId !== undefined} then ${input.blueprintId ?? null}::uuid else blueprint_id end,
        is_active = coalesce(${input.isActive ?? null}::boolean, is_active),
        is_default = coalesce(${input.isDefault ?? null}::boolean, is_default),
        updated_at = now() where id = ${id}::uuid`);
    });
    return this.get(ctx, id);
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<{ is_default: boolean }>(tx, sql`select is_default from pipeline where id = ${id}::uuid and deleted_at is null for update`);
      if (!cur) throw notFound('Pipeline not found');
      if (cur.is_default) throw conflict('The default pipeline cannot be deleted');
      const used = await row<{ n: string }>(tx, sql`select count(*) n from opportunity where pipeline_id = ${id}::uuid and deleted_at is null`);
      if (Number(used?.n) > 0) throw conflict(`${used!.n} deals still use this pipeline; move them first`);
      await tx.execute(sql`update pipeline set deleted_at = now() where id = ${id}::uuid`);
      await tx.execute(sql`update pipeline_stage set deleted_at = now() where pipeline_id = ${id}::uuid`);
    });
  }

  private async insertStages(tx: Tx, ctx: Pick<RequestContext, 'tenantId'>, pipelineId: string, stages: StageInputT[], kept: Map<string, string[]> = new Map()): Promise<void> {
    await this.assertRequirableFields(tx, stages.flatMap((s) => s.requiredFields ?? []));
    for (const [i, s] of stages.entries()) {
      // A client that does not send requiredFields (older editors) keeps what the stage already had.
      const required = s.requiredFields ?? kept.get(s.key) ?? [];
      const prob = s.type === 'WON' ? 100 : s.type === 'LOST' ? 0 : s.probability;
      await tx.execute(sql`insert into pipeline_stage (tenant_id, pipeline_id, stage_key, name, probability, stage_type, rot_after_days, color, checklist, tips, position, required_fields)
        values (${ctx.tenantId}, ${pipelineId}, ${s.key}, ${s.name}, ${prob}, ${s.type}, ${s.type === 'OPEN' ? s.rotAfterDays ?? null : null}, ${s.color ?? null},
          ${JSON.stringify(s.checklist ?? [])}::jsonb, ${s.tips ?? null}, ${i}, ${JSON.stringify([...new Set(required)])}::jsonb)`);
    }
  }

  /** Requirements may only name real, user-editable deal fields (never the stage itself or system columns). */
  private async assertRequirableFields(tx: Tx, names: string[]): Promise<void> {
    const wanted = [...new Set(names)];
    if (!wanted.length) return;
    const have = await rows<{ api_name: string }>(tx, sql`select f.api_name from field_metadata f join object_metadata o on o.id = f.object_id
      where o.api_name = 'opportunity' and f.is_active and f.api_name = any(${pgArray(wanted)}::text[])`);
    const ok = new Set(have.map((h) => h.api_name));
    const bad = wanted.filter((n) => !ok.has(n) || n === 'stage' || READONLY_SYSTEM_FIELDS.has(n));
    if (bad.length) throw badRequest('Some required fields are not deal fields', bad.map((n) => ({ field: 'requiredFields', message: `Unknown or unsupported field: ${n}` })));
  }

  /** Replaces the stages in order. Stages that still hold deals cannot be dropped. */
  async replaceStages(ctx: RequestContext, id: string, raw: unknown): Promise<Pipeline> {
    const stages = parse(Stages, raw);
    await this.db.withTenantTx(ctx, async (tx) => {
      const p = await row<{ is_default: boolean }>(tx, sql`select is_default from pipeline where id = ${id}::uuid and deleted_at is null for update`);
      if (!p) throw notFound('Pipeline not found');
      const existing = await rows<StageRow>(tx, sql`select * from pipeline_stage where pipeline_id = ${id}::uuid and deleted_at is null`);
      const keep = new Set(stages.map((s) => s.key));
      const dropped = existing.filter((e) => !keep.has(e.stage_key));
      if (dropped.length) {
        const busy = await rows<{ stage: string; n: string }>(tx, sql`select stage, count(*) n from opportunity
          where deleted_at is null and stage = any(${pgArray(dropped.map((d) => d.stage_key))}::text[])
            and (pipeline_id = ${id}::uuid ${p.is_default ? sql`or pipeline_id is null` : sql``}) group by stage`);
        if (busy.length) throw conflict(`Stages still hold deals: ${busy.map((b) => `${b.stage} (${b.n})`).join(', ')}`);
      }
      const kept = new Map(existing.map((e) => [e.stage_key, e.required_fields ?? []]));
      await tx.execute(sql`delete from pipeline_stage where pipeline_id = ${id}::uuid`);
      await this.insertStages(tx, ctx, id, stages, kept);
    });
    await this.syncStageOptions(ctx);
    return this.get(ctx, id);
  }

  /**
   * Opportunity.stage is a SELECT whose options must contain every stage key used by any pipeline, otherwise the records
   * engine rejects the value. Options are only ever added, so old deals keep rendering.
   */
  async syncStageOptions(ctx: RequestContext): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const f = await row<{ id: string; options: { value: string; label: string; color?: string; position?: number; probability?: number }[] | null }>(tx, sql`
        select f.id, f.options from field_metadata f join object_metadata o on o.id = f.object_id where o.api_name = 'opportunity' and f.api_name = 'stage'`);
      if (!f) return;
      const options = [...(f.options ?? [])];
      const have = new Set(options.map((o) => o.value));
      const st = await rows<StageRow>(tx, sql`select s.* from pipeline_stage s join pipeline p on p.id = s.pipeline_id
        where s.deleted_at is null and p.deleted_at is null order by p.is_default desc, p.created_at, s.position`);
      let changed = false;
      for (const s of st) {
        if (have.has(s.stage_key)) continue;
        have.add(s.stage_key);
        options.push({ value: s.stage_key, label: s.name, color: s.color ?? 'gray', position: options.length, probability: Number(s.probability) });
        changed = true;
      }
      if (!changed) return;
      await tx.execute(sql`update field_metadata set options = ${JSON.stringify(options)}::jsonb where id = ${f.id}`);
    });
    await this.metadata.invalidate(ctx.tenantId);
  }

  /** Per-stage deal counts and totals (per currency), plus weighted totals, for the Kanban header and forecasts. */
  async board(ctx: RequestContext, pipelineId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const [p] = await this.load(tx, sql`id = ${pipelineId}::uuid`);
      if (!p) throw notFound('Pipeline not found');
      const opps = await rows<{ stage: string; amount: unknown; is_rotting: boolean }>(tx, sql`select stage, amount, is_rotting from opportunity
        where deleted_at is null and (pipeline_id = ${pipelineId}::uuid ${p.isDefault ? sql`or pipeline_id is null` : sql``})`);
      const stages = p.stages.map((s) => {
        const mine = opps.filter((o) => o.stage === s.key);
        const total: Record<string, string> = {};
        const weighted: Record<string, string> = {};
        for (const o of mine) {
          if (!isMoney(o.amount)) continue;
          addTo(total, o.amount);
          addTo(weighted, weigh(o.amount, s.probability));
        }
        return { ...s, count: mine.length, rottingCount: mine.filter((o) => o.is_rotting).length, total, weighted };
      });
      return { pipeline: { id: p.id, name: p.name, isDefault: p.isDefault }, stages };
    });
  }
}
