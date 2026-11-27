import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { uuidv7 } from '@kasuwa/shared';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { conflict, notFound, unprocessable } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { RunEngineService } from './run-engine.service';
import { stableStringify, validateGraph, workflowDefinitionSchema, type WorkflowDefinition } from './shared';

const EMPTY_DEF: WorkflowDefinition = { trigger: { type: 'manual', settings: {}, nextStepIds: [] }, steps: [] };
const LOCK_MINUTES = 5;

type VersionRow = { id: string; version: number; status: string; trigger: unknown; steps: unknown; published_at: unknown; updated_at: unknown };

const versionDto = (v: VersionRow) => ({
  id: v.id, version: v.version, status: v.status, trigger: v.trigger, steps: v.steps,
  publishedAt: v.published_at ? toIso(v.published_at) : null, updatedAt: toIso(v.updated_at),
});

const hashOf = (def: WorkflowDefinition): string => createHash('sha256').update(stableStringify(def)).digest('hex');

@Injectable()
export class WorkflowsService {
  constructor(
    private readonly dbs: DbService,
    private readonly engine: RunEngineService,
  ) {}

  private t<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.dbs.withTenantTx(ctx, fn);
  }

  /** Validates shape, graph and that every trigger/step type is registered. Returns the parsed definition. */
  validate(input: unknown): WorkflowDefinition {
    const parsed = workflowDefinitionSchema.safeParse(input);
    if (!parsed.success) throw unprocessable('Invalid workflow definition', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    return parsed.data;
  }

  private publishErrors(def: WorkflowDefinition): { field: string; message: string }[] {
    const errs = validateGraph(def).map((message) => ({ field: 'steps', message }));
    const trig = this.engine.triggers.get(def.trigger.type);
    if (!trig) errs.push({ field: 'trigger.type', message: `Unknown trigger ${def.trigger.type}` });
    else if (trig.settings) {
      const r = trig.settings.safeParse(def.trigger.settings);
      if (!r.success) errs.push(...r.error.issues.map((i) => ({ field: `trigger.settings.${i.path.join('.')}`, message: i.message })));
    }
    for (const s of def.steps) if (!this.engine.actions.get(s.type)) errs.push({ field: `steps.${s.id}.type`, message: `Unknown step type ${s.type}` });
    return errs;
  }

  async list(ctx: RequestContext) {
    return this.t(ctx, async (tx) => {
      const r = await rows<{ id: string; name: string; description: string | null; active_version_id: string | null; updated_at: unknown; trigger_type: string | null; last_status: string | null }>(
        tx,
        sql`select w.id, w.name, w.description, w.active_version_id, w.updated_at,
          (select v.trigger ->> 'type' from workflow_version v where v.workflow_id = w.id order by (v.status = 'ACTIVE') desc, v.version desc limit 1) as trigger_type,
          (select status from workflow_run where workflow_id = w.id order by created_at desc limit 1) as last_status
          from workflow w where w.deleted_at is null order by w.updated_at desc`,
      );
      return r.map((w) => ({ id: w.id, name: w.name, description: w.description, activeVersionId: w.active_version_id, triggerType: w.trigger_type ?? undefined, updatedAt: toIso(w.updated_at), lastRunStatus: w.last_status }));
    });
  }

  private async insertVersion(tx: Tx, ctx: RequestContext, workflowId: string, version: number, status: string, def: WorkflowDefinition): Promise<string> {
    const id = uuidv7();
    await tx.execute(sql`insert into workflow_version (id, tenant_id, workflow_id, version, status, trigger, steps, definition_hash, created_by)
      values (${id}, ${ctx.tenantId}, ${workflowId}, ${version}, ${status}, ${JSON.stringify(def.trigger)}::jsonb, ${JSON.stringify(def.steps)}::jsonb, ${hashOf(def)}, ${ctx.userId})`);
    return id;
  }

  async create(ctx: RequestContext, name: string, def: WorkflowDefinition = EMPTY_DEF) {
    return this.t(ctx, async (tx) => {
      const id = uuidv7();
      await tx.execute(sql`insert into workflow (id, tenant_id, name, created_by) values (${id}, ${ctx.tenantId}, ${name}, ${ctx.userId})`);
      await this.insertVersion(tx, ctx, id, 1, 'DRAFT', def);
      return { id, name, activeVersionId: null };
    });
  }

  async detail(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const w = await row<{ id: string; name: string; description: string | null; active_version_id: string | null }>(tx, sql`select id, name, description, active_version_id from workflow where id = ${id} and deleted_at is null`);
      if (!w) throw notFound('Workflow not found');
      const versions = await rows<VersionRow>(tx, sql`select id, version, status, trigger, steps, published_at, updated_at from workflow_version where workflow_id = ${id} order by version desc`);
      return { id: w.id, name: w.name, description: w.description, activeVersionId: w.active_version_id, versions: versions.map(versionDto) };
    });
  }

  async duplicate(ctx: RequestContext, id: string) {
    const d = await this.detail(ctx, id);
    const src = d.versions.find((v) => v.status === 'ACTIVE') ?? d.versions[0];
    return this.create(ctx, `${d.name} (copy)`, src ? this.validate({ trigger: src.trigger, steps: src.steps }) : EMPTY_DEF);
  }

  async newDraft(ctx: RequestContext, id: string, fromVersionId: string) {
    return this.t(ctx, async (tx) => {
      const from = await row<VersionRow>(tx, sql`select id, version, status, trigger, steps, published_at, updated_at from workflow_version where id = ${fromVersionId} and workflow_id = ${id}`);
      if (!from) throw notFound('Version not found');
      const draft = await row(tx, sql`select 1 from workflow_version where workflow_id = ${id} and status = 'DRAFT'`);
      if (draft) throw conflict('This workflow already has a draft. Edit or publish it first.');
      const max = (await row<{ v: number }>(tx, sql`select max(version) as v from workflow_version where workflow_id = ${id}`))!.v;
      const vid = await this.insertVersion(tx, ctx, id, max + 1, 'DRAFT', this.validate({ trigger: from.trigger, steps: from.steps }));
      const v = (await row<VersionRow>(tx, sql`select id, version, status, trigger, steps, published_at, updated_at from workflow_version where id = ${vid}`))!;
      return versionDto(v);
    });
  }

  private async acquireLock(tx: Tx, ctx: RequestContext, workflowId: string): Promise<void> {
    const held = await row<{ user_id: string; expires_at: unknown }>(tx, sql`select user_id, expires_at from workflow_edit_lock where workflow_id = ${workflowId} for update`);
    if (held && held.user_id !== ctx.userId && new Date(toIso(held.expires_at)) > new Date()) throw conflict('Another user is editing this workflow');
    await tx.execute(sql`insert into workflow_edit_lock (workflow_id, tenant_id, user_id, expires_at)
      values (${workflowId}, ${ctx.tenantId}, ${ctx.userId}, now() + ${`${LOCK_MINUTES} minutes`}::interval)
      on conflict (workflow_id) do update set user_id = excluded.user_id, expires_at = excluded.expires_at`);
  }

  async saveDraft(ctx: RequestContext, id: string, versionId: string, input: unknown) {
    const def = this.validate(input);
    return this.t(ctx, async (tx) => {
      const v = await row<{ status: string }>(tx, sql`select status from workflow_version where id = ${versionId} and workflow_id = ${id} for update`);
      if (!v) throw notFound('Version not found');
      if (v.status !== 'DRAFT') throw conflict('Only a draft can be edited. Create a new draft from this version.');
      await this.acquireLock(tx, ctx, id);
      const r = await row<VersionRow>(tx, sql`update workflow_version set trigger = ${JSON.stringify(def.trigger)}::jsonb, steps = ${JSON.stringify(def.steps)}::jsonb,
        definition_hash = ${hashOf(def)}, updated_at = now() where id = ${versionId} returning id, version, status, trigger, steps, published_at, updated_at`);
      await tx.execute(sql`update workflow set updated_at = now() where id = ${id}`);
      return versionDto(r!);
    });
  }

  /** Draft -> ACTIVE; the previous active version becomes DEACTIVATED. Runs in flight keep their own version. */
  async publish(ctx: RequestContext, id: string, versionId: string) {
    return this.t(ctx, async (tx) => {
      const v = await row<VersionRow>(tx, sql`select id, version, status, trigger, steps, published_at, updated_at from workflow_version where id = ${versionId} and workflow_id = ${id} for update`);
      if (!v) throw notFound('Version not found');
      if (v.status !== 'DRAFT') throw conflict('Only a draft can be published');
      const def = this.validate({ trigger: v.trigger, steps: v.steps });
      const errs = this.publishErrors(def);
      if (errs.length) throw unprocessable('The workflow cannot be published', errs);
      await tx.execute(sql`update workflow_version set status = 'DEACTIVATED' where workflow_id = ${id} and status = 'ACTIVE'`);
      const r = await row<VersionRow>(tx, sql`update workflow_version set status = 'ACTIVE', published_at = now(), updated_at = now() where id = ${versionId} returning id, version, status, trigger, steps, published_at, updated_at`);
      await tx.execute(sql`update workflow set active_version_id = ${versionId}, updated_at = now() where id = ${id}`);
      await tx.execute(sql`delete from workflow_edit_lock where workflow_id = ${id}`);
      return versionDto(r!);
    });
  }

  /** Starts a run on any version (test runs of drafts included). */
  async startRun(ctx: RequestContext, workflowId: string, versionId: string, triggerPayload: unknown, recordId?: string) {
    const runId = await this.t(ctx, async (tx) => {
      const v = await row<{ trigger: unknown; steps: unknown; workflow_id: string }>(tx, sql`select trigger, steps, workflow_id from workflow_version where id = ${versionId} and workflow_id = ${workflowId}`);
      if (!v) throw notFound('Version not found');
      const def = this.validate({ trigger: v.trigger, steps: v.steps });
      const state = this.engine.newState(def, triggerPayload, { workflowIds: [workflowId], depth: 1 });
      return this.engine.createRun(tx, ctx, { workflowId, versionId, triggerType: def.trigger.type, recordId: recordId ?? null, state });
    });
    await this.engine.start(ctx.tenantId, runId);
    return this.run(ctx, runId, false);
  }

  /** Manual trigger from the command menu: one run per record (bulk) on the active version. */
  async triggerManual(ctx: RequestContext, workflowId: string, recordIds: string[], object?: string) {
    const w = await this.t(ctx, (tx) => row<{ active_version_id: string | null }>(tx, sql`select active_version_id from workflow where id = ${workflowId} and deleted_at is null`));
    if (!w?.active_version_id) throw conflict('The workflow has no published version');
    const ids = recordIds.length ? recordIds : [undefined];
    const runs = [];
    for (const rid of ids.slice(0, 500)) runs.push(await this.startRun(ctx, workflowId, w.active_version_id, { object, recordId: rid, recordIds: rid ? [rid] : [] }, rid));
    return runs;
  }

  async runs(ctx: RequestContext, workflowId: string, status?: string) {
    return this.t(ctx, async (tx) => {
      const r = await rows<Record<string, unknown>>(tx, sql`select id, workflow_id, version_id, status, trigger_type, started_at, finished_at, error, created_at from workflow_run
        where workflow_id = ${workflowId} ${status ? sql`and status = ${status}` : sql``} order by created_at desc limit 100`);
      return r.map(runDto);
    });
  }

  async runsForRecord(ctx: RequestContext, recordId: string, limit: number) {
    return this.t(ctx, async (tx) => {
      const r = await rows<Record<string, unknown>>(tx, sql`select r.id, r.workflow_id, r.version_id, r.status, r.trigger_type, r.started_at, r.finished_at, r.error, r.created_at, w.name as workflow_name
        from workflow_run r join workflow w on w.id = r.workflow_id where r.record_id = ${recordId} order by r.created_at desc limit ${limit}`);
      return r.map((x) => ({ ...runDto(x), workflowName: x.workflow_name }));
    });
  }

  async run(ctx: RequestContext, runId: string, withState = true) {
    return this.t(ctx, async (tx) => {
      const r = await row<Record<string, unknown>>(tx, sql`select * from workflow_run where id = ${runId}`);
      if (!r) throw notFound('Run not found');
      return { ...runDto(r), ...(withState ? { state: r.state } : {}) };
    });
  }
}

export function runDto(r: Record<string, unknown>) {
  return {
    id: r.id, workflowId: r.workflow_id, versionId: r.version_id, status: r.status, triggerType: r.trigger_type,
    startedAt: r.started_at ? toIso(r.started_at) : undefined, finishedAt: r.finished_at ? toIso(r.finished_at) : undefined, error: r.error ?? null,
  };
}
