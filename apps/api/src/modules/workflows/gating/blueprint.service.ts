import { Injectable, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { uuidv7 } from '@kasuwa/shared';
import { DbService, rows, type Tx } from '../../../core/db/db.service';
import { badRequest, unprocessable } from '../../../core/http/problem';
import { RecordsService } from '../../../core/records/records.service';
import { RecordWriteHookRegistry } from '../../../core/records/write-hooks';
import type { RequestContext } from '../../../core/request-context/request-context';
import { z } from 'zod';
import { parseExpression, type TransitionDef } from '../shared';
import { writeTimeline } from '../timeline';
import { gatingRequirementsSchema, gatingTransitionDefSchema, listTransitions, type GatingFacts } from './blueprint';
import { createBlueprintHook, type HookEnv } from './pre-write-hooks';

type DefRow = { id: string; object: string; field: string; from_option: string | null; to_option: string; requirements: unknown };
const toDef = (r: DefRow): TransitionDef => gatingTransitionDefSchema.parse({ id: r.id, object: r.object, field: r.field, fromOption: r.from_option, toOption: r.to_option, requirements: r.requirements }) as TransitionDef;

const SaveSchema = z.object({
  object: z.string().min(1),
  field: z.string().min(1),
  transitions: z.array(z.object({ fromOption: z.string().nullable(), toOption: z.string().min(1), requirements: gatingRequirementsSchema.default({ requiredFields: [], requiredAttachments: 0, checklist: [] }) })).max(200),
});

@Injectable()
export class BlueprintService implements OnModuleInit {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly hooks: RecordWriteHookRegistry,
  ) {}

  onModuleInit(): void {
    this.hooks.register(
      createBlueprintHook({
        transitions: (env, object) => this.loadDefs(env.tx, object),
        facts: (env, object, id) => this.facts(env.tx, object, id),
        onApplied: (env, object, id, applied) => this.spend(env, object, id, applied),
      }),
    );
  }

  private async loadDefs(tx: Tx, object: string, field?: string): Promise<TransitionDef[]> {
    const r = await rows<DefRow>(tx, sql`select id, object, field, from_option, to_option, requirements from transition_def where object = ${object} ${field ? sql`and field = ${field}` : sql``} order by position, created_at`);
    return r.map(toDef);
  }

  private async facts(tx: Tx, object: string, id: string | undefined): Promise<Omit<GatingFacts, 'record' | 'now'>> {
    if (!id) return { attachmentCount: 0, checklistDone: new Set(), approvedProcessIds: new Set() };
    const [att] = await rows<{ n: number }>(tx, sql`select count(*)::int as n from attachment where target_object = ${object} and target_id = ${id} and deleted_at is null`);
    const ticks = await rows<{ transition_id: string; item_id: string }>(tx, sql`select transition_id, item_id from transition_checklist_state where record_id = ${id}`);
    const approved = await rows<{ process_id: string }>(tx, sql`select process_id from approval_request where object = ${object} and record_id = ${id} and status = 'APPROVED' and consumed_at is null`);
    return {
      attachmentCount: att?.n ?? 0,
      checklistDone: new Set(ticks.map((t) => `${t.transition_id}:${t.item_id}`)),
      approvedProcessIds: new Set(approved.map((a) => a.process_id)),
    };
  }

  /** A gated move succeeded: approvals and checklist ticks are spent, and the move goes on the timeline. */
  private async spend(env: HookEnv, object: string, id: string | undefined, applied: TransitionDef[]): Promise<void> {
    if (!id) return;
    for (const t of applied) {
      await env.tx.execute(sql`delete from transition_checklist_state where transition_id = ${t.id} and record_id = ${id}`);
      if (t.requirements.approvalProcessId) {
        await env.tx.execute(sql`update approval_request set consumed_at = now() where object = ${object} and record_id = ${id} and process_id = ${t.requirements.approvalProcessId} and status = 'APPROVED' and consumed_at is null`);
      }
      const task = t.requirements.createTask;
      if (task) {
        const due = task.dueInDays != null ? new Date(Date.now() + task.dueInDays * 86_400_000).toISOString() : null;
        const [made] = await rows<{ id: string }>(env.tx, sql`insert into task (tenant_id, title, due_at, status, assignee_id, created_by, updated_by)
          values (${env.ctx.tenantId}, ${task.title}, ${due}, 'TODO', ${env.ctx.memberId}, ${JSON.stringify({ source: 'SYSTEM', name: 'Blueprint' })}::jsonb, ${JSON.stringify({ source: 'SYSTEM', name: 'Blueprint' })}::jsonb) returning id`);
        await env.tx.execute(sql`insert into task_target (tenant_id, task_id, target_object, target_id) values (${env.ctx.tenantId}, ${made!.id}, ${object}, ${id})`);
      }
      await writeTimeline(env.tx, env.ctx, { name: 'stage.changed', targetObject: object, targetId: id, properties: { field: t.field, from: t.fromOption, to: t.toOption } });
    }
  }

  async defs(ctx: RequestContext, object: string, field?: string): Promise<TransitionDef[]> {
    return this.dbs.withTenantTx(ctx, (tx) => this.loadDefs(tx, object, field));
  }

  /** Replaces the whole transition set of one (object, field). Requirement ids of surviving transitions are kept. */
  async replace(ctx: RequestContext, input: unknown): Promise<TransitionDef[]> {
    const p = SaveSchema.safeParse(input);
    if (!p.success) throw badRequest('Invalid blueprint', p.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const { object, field, transitions } = p.data;
    const seen = new Set<string>();
    for (const t of transitions) {
      const cond: unknown = t.requirements.condition;
      if (typeof cond === 'string') {
        try { parseExpression(cond); } catch (e) { throw badRequest('Invalid stage condition', [{ field: `transitions.${t.toOption}.requirements.condition`, message: (e as Error).message }]); }
      }
      const k = `${t.fromOption ?? ''}>${t.toOption}`;
      if (seen.has(k)) throw unprocessable(`Duplicate transition ${k}`);
      seen.add(k);
    }
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const existing = await this.loadDefs(tx, object, field);
      const keep = new Map(existing.map((e) => [`${e.fromOption ?? ''}>${e.toOption}`, e.id]));
      await tx.execute(sql`delete from transition_def where object = ${object} and field = ${field}`);
      let pos = 0;
      for (const t of transitions) {
        const id = keep.get(`${t.fromOption ?? ''}>${t.toOption}`) ?? uuidv7();
        await tx.execute(sql`insert into transition_def (id, tenant_id, object, field, from_option, to_option, requirements, position)
          values (${id}, ${ctx.tenantId}, ${object}, ${field}, ${t.fromOption}, ${t.toOption}, ${JSON.stringify(t.requirements)}::jsonb, ${pos++})`);
      }
      return this.loadDefs(tx, object, field);
    });
  }

  /** Valid next transitions for one record, with whatever is still missing. */
  async forRecord(ctx: RequestContext, object: string, id: string, field: string) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const record = await this.records.get(tx, ctx, object, id);
      const defs = await this.loadDefs(tx, object, field);
      const facts = await this.facts(tx, object, id);
      const current = (record[field] as string | null | undefined) ?? null;
      return listTransitions(defs, object, field, current, { ...facts, record, now: new Date(), roleIds: ctx.roleIds });
    });
  }

  async tick(ctx: RequestContext, object: string, id: string, transitionId: string, itemId: string, done: boolean, userId: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, object, id); // read access + tenant/programme visibility
      if (done) {
        await tx.execute(sql`insert into transition_checklist_state (tenant_id, transition_id, record_id, item_id, done_by) values (${ctx.tenantId}, ${transitionId}, ${id}, ${itemId}, ${userId})
          on conflict (transition_id, record_id, item_id) do nothing`);
      } else {
        await tx.execute(sql`delete from transition_checklist_state where transition_id = ${transitionId} and record_id = ${id} and item_id = ${itemId}`);
      }
    });
  }
}
