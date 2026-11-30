import { pgArray } from './pg';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row, rows, type Tx } from '../../core/db/db.service';
import { ProblemException, unprocessable } from '../../core/http/problem';
import { RecordWriteHookRegistry, type RecordWriteHookInput } from '../../core/records/write-hooks';
import { isMoney, weigh } from './money';
import { PipelinesService, type Stage } from './pipelines.service';
import { missingRequiredFields, movePolicy } from './stage-requirements';

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const MAX_HIERARCHY_DEPTH = 12;

/**
 * Synchronous write rules for the sales objects. They run inside the write transaction, so a rejected write leaves no trace.
 * Derived values (probability, weighted amount, stage clock) are written through `system`, not the caller's patch, so
 * field permissions on those read-only fields do not get in the way.
 */
@Injectable()
export class SalesHooks implements OnModuleInit {
  constructor(private readonly hooks: RecordWriteHookRegistry, private readonly pipelines: PipelinesService) {}

  onModuleInit(): void {
    this.hooks.register({ id: 'sales.opportunity-stage', objects: ['opportunity'], ops: ['create', 'update'], order: 40, run: (i) => this.opportunity(i) });
    this.hooks.register({ id: 'sales.account-hierarchy', objects: ['company'], ops: ['create', 'update'], order: 40, run: (i) => this.hierarchy(i) });
    this.hooks.register({ id: 'sales.tags-valid', objects: ['person', 'company', 'lead', 'opportunity'], ops: ['create', 'update'], order: 40, run: (i) => this.tagIds(i) });
    this.hooks.register({ id: 'sales.tag-unique', objects: ['tag'], ops: ['create', 'update'], order: 40, run: (i) => this.tagName(i) });
    this.hooks.register({ id: 'sales.split', objects: ['opportunitySplit'], ops: ['create', 'update'], order: 40, run: (i) => this.split(i) });
    this.hooks.register({ id: 'sales.team', objects: ['opportunityTeamMember'], ops: ['create', 'update'], order: 40, run: (i) => this.team(i) });
    this.hooks.register({ id: 'sales.contact-role', objects: ['contactRole'], ops: ['create', 'update'], order: 40, run: (i) => this.contactRole(i) });
    this.hooks.register({ id: 'sales.household', objects: ['household'], ops: ['update'], order: 40, run: (i) => this.household(i) });
  }

  /** Stage -> probability, stage clock, weighted amount, and the closed-deal reason rule. */
  private async opportunity({ ctx, op, before, patch, system, tx }: RecordWriteHookInput): Promise<void> {
    const sys = system ?? {};
    const pipelineId = patch.pipelineId !== undefined ? str(patch.pipelineId) : str(before?.pipelineId);
    const pipelineChanged = op === 'update' && patch.pipelineId !== undefined && str(patch.pipelineId) !== str(before?.pipelineId);
    const stageGiven = typeof patch.stage === 'string';
    const touches = op === 'create' || stageGiven || pipelineChanged || 'amount' in patch || 'winLossReason' in patch;
    if (!touches) return;

    const effective = pipelineId ?? (await this.pipelines.ensureDefault(tx, ctx));
    if (pipelineId) {
      const p = await row<{ is_active: boolean }>(tx, sql`select is_active from pipeline where id = ${pipelineId}::uuid and deleted_at is null`);
      if (!p) throw unprocessable('Pipeline not found', [{ field: 'pipelineId', message: 'Unknown pipeline' }]);
      if (!p.is_active && (op === 'create' || pipelineChanged)) throw unprocessable('Pipeline is inactive', [{ field: 'pipelineId', message: 'Inactive pipeline' }]);
    }

    const stages = await this.pipelines.stagesOf(tx, effective);
    if (!stages.length) return; // an empty pipeline cannot validate anything; leave the write alone
    const beforeStage = str(before?.stage);
    let key = stageGiven ? (patch.stage as string) : beforeStage;
    if (op === 'create' && !stageGiven) key = stages.find((s) => s.type === 'OPEN')?.key ?? stages[0]!.key;
    const stage: Stage | undefined = stages.find((s) => s.key === key);
    if (!stage) {
      // A key no pipeline knows is plain invalid input: let the records validator answer with its per-field 400.
      const known = key ? await row(tx, sql`select 1 as x from pipeline_stage where stage_key = ${key} and deleted_at is null limit 1`) : null;
      if (!known) return;
      throw unprocessable(`Stage ${key ?? ''} is not part of the pipeline`, [{ field: 'stage', message: `Choose one of: ${stages.map((s) => s.key).join(', ')}` }]);
    }
    if (op === 'create' && !stageGiven) patch.stage = stage.key;

    const stageChanged = op === 'create' || stage.key !== beforeStage || pipelineChanged;
    if (stageChanged) {
      sys.probability = stage.probability;
      sys.stageEnteredAt = new Date().toISOString();
      sys.isRotting = false;
      sys.rottingSince = null;
    }

    if (stageChanged && stage.requiredFields.length && movePolicy({ stages, from: pipelineChanged ? null : beforeStage, to: stage, pipelineChanged, isCreate: op === 'create' }) === 'enforce') {
      const missing = missingRequiredFields(stage, { ...(before ?? {}), ...patch, ...sys });
      if (missing.length) await this.rejectMissing(tx, stage, missing);
    }

    if (stage.type !== 'OPEN') {
      const reason = patch.winLossReason !== undefined ? str(patch.winLossReason) : str(before?.winLossReason);
      if (!reason) throw unprocessable('A win/loss reason is required to close a deal', [{ field: 'winLossReason', message: 'Required when the stage is closed' }]);
    }

    const amount = 'amount' in patch ? patch.amount : before?.amount;
    if (stageChanged || 'amount' in patch) {
      const prob = stageChanged ? stage.probability : Number(before?.probability ?? stage.probability);
      sys.weightedAmount = isMoney(amount) ? weigh(amount, prob) : null;
    }
    Object.assign(system ?? {}, sys);
  }

  /** One 422 for every write path (REST, GraphQL, batch, import, kanban, workflows): the records layer runs this hook for all of them. */
  private async rejectMissing(tx: Tx, stage: Stage, missing: string[]): Promise<never> {
    const labels = await rows<{ api_name: string; label: string }>(tx, sql`select f.api_name, f.label from field_metadata f join object_metadata o on o.id = f.object_id
      where o.api_name = 'opportunity' and f.api_name = any(${pgArray(missing)}::text[])`);
    const label = (n: string) => labels.find((l) => l.api_name === n)?.label ?? n;
    throw new ProblemException(422, 'Unprocessable Entity', `Complete ${missing.map(label).join(', ')} before moving to ${stage.name}`,
      missing.map((field) => ({ field, message: `Required to enter ${stage.name}` })), 'stage-requirements');
  }

  private async hierarchy({ id, patch, tx }: RecordWriteHookInput): Promise<void> {
    const parent = str(patch.parentAccountId);
    if (!parent) return;
    if (id && parent === id) throw unprocessable('An account cannot be its own parent', [{ field: 'parentAccountId', message: 'Pick a different account' }]);
    if (!id) return; // a brand-new account cannot already be someone's ancestor
    const hit = await row(tx, sql`
      with recursive up(id, depth) as (
        select ${parent}::uuid, 1
        union all select c.parent_account_id, up.depth + 1 from company c join up on c.id = up.id where c.parent_account_id is not null and up.depth < ${MAX_HIERARCHY_DEPTH + 1})
      select 1 as hit from up where id = ${id}::uuid limit 1`);
    if (hit) throw unprocessable('That parent would create a cycle in the account hierarchy', [{ field: 'parentAccountId', message: 'Creates a cycle' }]);
    const depth = await row<{ d: number }>(tx, sql`
      with recursive up(id, depth) as (
        select ${parent}::uuid, 1
        union all select c.parent_account_id, up.depth + 1 from company c join up on c.id = up.id where c.parent_account_id is not null and up.depth < ${MAX_HIERARCHY_DEPTH + 1})
      select max(depth) d from up`);
    if ((depth?.d ?? 0) > MAX_HIERARCHY_DEPTH) throw unprocessable(`Hierarchies are limited to ${MAX_HIERARCHY_DEPTH} levels`, [{ field: 'parentAccountId', message: 'Too deep' }]);
  }

  private async tagIds({ patch, tx }: RecordWriteHookInput): Promise<void> {
    if (patch.tagIds === undefined || patch.tagIds === null) return;
    if (!Array.isArray(patch.tagIds)) throw unprocessable('tagIds must be a list', [{ field: 'tagIds', message: 'Expected a list of tag ids' }]);
    const ids = [...new Set(patch.tagIds.map(String))];
    if (ids.length > 50) throw unprocessable('At most 50 tags per record', [{ field: 'tagIds', message: 'Too many tags' }]);
    if (ids.some((x) => !/^[0-9a-f-]{36}$/i.test(x))) throw unprocessable('Invalid tag id', [{ field: 'tagIds', message: 'Expected uuids' }]);
    if (ids.length) {
      const found = await rows<{ id: string }>(tx, sql`select id from tag where id = any(${pgArray(ids)}::uuid[]) and deleted_at is null`);
      const missing = ids.filter((x) => !found.some((f) => f.id === x));
      if (missing.length) throw unprocessable('Unknown tag', [{ field: 'tagIds', message: `Unknown tag ids: ${missing.join(', ')}` }]);
    }
    patch.tagIds = ids;
  }

  private async tagName({ id, patch, before, tx }: RecordWriteHookInput): Promise<void> {
    if (patch.name === undefined && before) return;
    const name = String(patch.name ?? '').trim();
    if (!name) throw unprocessable('A tag needs a name', [{ field: 'name', message: 'Required' }]);
    patch.name = name;
    const dup = await row(tx, sql`select 1 as x from tag where lower(name) = lower(${name}) and deleted_at is null ${id ? sql`and id <> ${id}::uuid` : sql``} limit 1`);
    if (dup) throw unprocessable('A tag with this name already exists', [{ field: 'name', message: 'Duplicate tag name' }]);
  }

  private async split({ id, patch, before, tx }: RecordWriteHookInput): Promise<void> {
    const percent = patch.percent !== undefined ? Number(patch.percent) : Number(before?.percent);
    if (!(percent > 0 && percent <= 100)) throw unprocessable('A split must be between 0 and 100 percent', [{ field: 'percent', message: 'Out of range' }]);
    const opp = str(patch.opportunityId) ?? str(before?.opportunityId);
    if (!opp) return;
    const others = await row<{ s: string | null }>(tx, sql`select sum(percent) s from opportunity_split where opportunity_id = ${opp}::uuid and deleted_at is null ${id ? sql`and id <> ${id}::uuid` : sql``}`);
    if (Number(others?.s ?? 0) + percent > 100.0001) throw unprocessable('Splits cannot total more than 100 percent', [{ field: 'percent', message: 'Total would exceed 100' }]);
  }

  private async team({ id, patch, before, tx }: RecordWriteHookInput): Promise<void> {
    const opp = str(patch.opportunityId) ?? str(before?.opportunityId);
    const member = str(patch.memberId) ?? str(before?.memberId);
    if (!opp || !member) return;
    const dup = await row(tx, sql`select 1 as x from opportunity_team_member where opportunity_id = ${opp}::uuid and member_id = ${member}::uuid and deleted_at is null ${id ? sql`and id <> ${id}::uuid` : sql``} limit 1`);
    if (dup) throw unprocessable('This member is already on the deal team', [{ field: 'memberId', message: 'Already a team member' }]);
  }

  private async contactRole({ id, patch, before }: RecordWriteHookInput): Promise<void> {
    const company = patch.companyId !== undefined ? str(patch.companyId) : str(before?.companyId);
    const opp = patch.opportunityId !== undefined ? str(patch.opportunityId) : str(before?.opportunityId);
    if (!company && !opp) throw unprocessable('A contact role needs an account or a deal', [{ field: 'companyId', message: 'Provide an account or a deal' }]);
    const person = str(patch.personId) ?? str(before?.personId);
    const boss = patch.reportsToPersonId !== undefined ? str(patch.reportsToPersonId) : str(before?.reportsToPersonId);
    if (person && boss && person === boss) throw unprocessable('A contact cannot report to themselves', [{ field: 'reportsToPersonId', message: 'Pick someone else' }]);
    void id;
  }

  private async household({ id, patch, tx }: RecordWriteHookInput): Promise<void> {
    const primary = str(patch.primaryContactId);
    if (!primary || !id) return;
    const member = await row(tx, sql`select 1 as x from person where id = ${primary}::uuid and household_id = ${id}::uuid and deleted_at is null`);
    if (!member) throw unprocessable('The primary contact must belong to the household', [{ field: 'primaryContactId', message: 'Not a household member' }]);
  }
}

export type { Tx };
