import { Inject, Injectable } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';
import { diffAssignments, matchTerritories, wouldCycle, type AssignmentRow, type TerritoryNode } from './territory.logic';
import type { TerritoryMember, TerritoryPort, TerritoryResolution, TerritoryTarget } from './ports';

export type ReassignStats = {
  modelId: string;
  accounts: number;
  assignedAccounts: number;
  unassignedAccounts: number;
  added: number;
  removed: number;
};

/** Objects that follow their account's territory. Table names are fixed literals, never user input. */
const FOLLOWERS = [
  { object: 'person', table: 'person', accountField: 'companyId', column: 'company_id' },
  { object: 'opportunity', table: 'opportunity', accountField: 'companyId', column: 'company_id' },
] as const;
const CHUNK = 200;

@Injectable()
export class TerritoryService implements TerritoryPort {
  constructor(private readonly db: DbService, @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway) {}

  async activeModelId(tx: Tx): Promise<string | null> {
    return (await row<{ id: string }>(tx, sql`select id from territory_model where status = 'ACTIVE' and deleted_at is null`))?.id ?? null;
  }

  private nodes(tx: Tx, modelId: string): Promise<TerritoryNode[]> {
    return rows<TerritoryNode>(tx, sql`select id, name, parent_id as "parentId", criteria, position from territory where model_id = ${modelId} and deleted_at is null`);
  }

  /** Makes a model the only active one (the previous active model is archived) and re-runs assignment. */
  async activate(ctx: RequestContext, modelId: string): Promise<{ stats: ReassignStats }> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const m = await row<{ id: string; status: string }>(tx, sql`select id, status from territory_model where id = ${modelId} and deleted_at is null`);
      if (!m) throw notFound('Territory model not found');
      if (m.status === 'ARCHIVED') throw conflict('An archived model cannot be activated; clone it into a planning model first');
      await tx.execute(sql`update territory_model set status = 'ARCHIVED', updated_at = now() where status = 'ACTIVE' and id <> ${modelId}`);
      await tx.execute(sql`update territory_model set status = 'ACTIVE', activated_at = now(), updated_at = now() where id = ${modelId}`);
    });
    return { stats: await this.reassign(ctx, modelId) };
  }

  /** Copies a model with its hierarchy, rules and members into a new PLANNING model (for what-if work). */
  async clone(ctx: RequestContext, modelId: string, name: string): Promise<{ id: string }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from territory_model where id = ${modelId} and deleted_at is null`))) throw notFound('Territory model not found');
      const created = (await row<{ id: string }>(tx, sql`insert into territory_model (tenant_id, name, status) values (${ctx.tenantId}, ${name}, 'PLANNING') returning id`))!;
      const old = await rows<{ id: string; name: string; description: string | null; parent_id: string | null; criteria: unknown }>(
        tx, sql`select id, name, description, parent_id, criteria from territory where model_id = ${modelId} and deleted_at is null`);
      const map = new Map<string, string>();
      for (const t of old) {
        const r = (await row<{ id: string }>(tx, sql`insert into territory (tenant_id, model_id, name, description, criteria)
          values (${ctx.tenantId}, ${created.id}, ${t.name}, ${t.description}, ${JSON.stringify(t.criteria)}::jsonb) returning id`))!;
        map.set(t.id, r.id);
      }
      for (const t of old) if (t.parent_id && map.has(t.parent_id)) await tx.execute(sql`update territory set parent_id = ${map.get(t.parent_id)!} where id = ${map.get(t.id)!}`);
      const members = await rows<{ territory_id: string; member_id: string; role: string }>(
        tx, sql`select territory_id, member_id, role from territory_member where territory_id in (select id from territory where model_id = ${modelId})`);
      for (const m of members) {
        if (map.has(m.territory_id)) await tx.execute(sql`insert into territory_member (tenant_id, territory_id, member_id, role) values (${ctx.tenantId}, ${map.get(m.territory_id)!}, ${m.member_id}, ${m.role})`);
      }
      return created;
    });
  }

  /** Write-hook helper: same-model parent and no cycle. Returns an error message or null. */
  async validateParent(tx: Tx, id: string | undefined, modelId: string | undefined, parentId: string | null | undefined): Promise<string | null> {
    if (!parentId) return null;
    const parent = await row<{ model_id: string }>(tx, sql`select model_id from territory where id = ${parentId}`);
    if (!parent) return 'Parent territory not found';
    if (modelId && parent.model_id !== modelId) return 'Parent must belong to the same model';
    if (id) {
      const all = await rows<{ id: string; parentId: string | null }>(tx, sql`select id, parent_id as "parentId" from territory`);
      if (wouldCycle(new Map(all.map((a) => [a.id, a])), id, parentId)) return 'A territory cannot be its own ancestor';
    }
    return null;
  }

  // ---- members ----
  async members(ctx: RequestContext, territoryId: string): Promise<TerritoryMember[]> {
    return this.db.withTenantTx(ctx, (tx) => rows<TerritoryMember>(tx, sql`select member_id as "memberId", role from territory_member where territory_id = ${territoryId} order by created_at`));
  }

  async setMember(ctx: RequestContext, territoryId: string, memberId: string, role: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from territory where id = ${territoryId}`))) throw notFound('Territory not found');
      if (!(await row(tx, sql`select 1 from tenant_member where id = ${memberId}`))) throw badRequest('Unknown member');
      await tx.execute(sql`insert into territory_member (tenant_id, territory_id, member_id, role) values (${ctx.tenantId}, ${territoryId}, ${memberId}, ${role})
        on conflict (territory_id, member_id) do update set role = excluded.role`);
    });
  }

  async removeMember(ctx: RequestContext, territoryId: string, memberId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`delete from territory_member where territory_id = ${territoryId} and member_id = ${memberId}`);
    });
  }

  // ---- assignment engine ----
  /**
   * Re-evaluates every account against a model's rules. Accounts are read through the records layer, so the caller's
   * permissions apply: accounts the caller cannot read are neither evaluated nor reassigned.
   * Contacts and opportunities of an account follow it. MANUAL assignments are never touched.
   */
  async reassign(ctx: RequestContext, modelId?: string, opts: { dryRun?: boolean } = {}): Promise<ReassignStats> {
    const id = modelId ?? (await this.db.withTenantTx(ctx, (tx) => this.activeModelId(tx)));
    if (!id) throw conflict('No active territory model');
    const nodes = await this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from territory_model where id = ${id} and deleted_at is null`))) throw notFound('Territory model not found');
      return this.nodes(tx, id);
    });

    const desired: AssignmentRow[] = [];
    const accountIds: string[] = [];
    const accountTerritories = new Map<string, string[]>();
    for await (const page of iterateRecords(this.gateway, ctx, 'company', {})) {
      for (const acc of page) {
        accountIds.push(acc.id);
        const hits = matchTerritories(nodes, acc);
        accountTerritories.set(acc.id, hits.map((h) => h.id));
        for (const h of hits) desired.push({ object: 'company', recordId: acc.id, territoryId: h.id });
      }
    }
    const scanned = new Set<string>(accountIds);
    for (const f of FOLLOWERS) {
      for (let i = 0; i < accountIds.length; i += CHUNK) {
        const filter = { [f.accountField]: { in: accountIds.slice(i, i + CHUNK) } } as Filter;
        for await (const page of iterateRecords(this.gateway, ctx, f.object, { filter })) {
          for (const r of page) {
            scanned.add(r.id);
            for (const t of accountTerritories.get(r[f.accountField] as string) ?? []) desired.push({ object: f.object, recordId: r.id, territoryId: t });
          }
        }
      }
    }

    return this.db.withTenantTx(ctx, async (tx) => {
      const stored = await rows<AssignmentRow>(
        tx, sql`select object, record_id as "recordId", territory_id as "territoryId" from territory_assignment where model_id = ${id} and source = 'RULE'`);
      // Rows of records outside the caller's read scope stay as they are.
      const existing = stored.filter((s) => scanned.has(s.recordId));
      const { add, remove } = diffAssignments(existing, desired);
      if (!opts.dryRun) {
        for (const a of add) {
          await tx.execute(sql`insert into territory_assignment (tenant_id, model_id, territory_id, object, record_id, source)
            values (${ctx.tenantId}, ${id}, ${a.territoryId}, ${a.object}, ${a.recordId}, 'RULE') on conflict do nothing`);
        }
        for (const a of remove) {
          await tx.execute(sql`delete from territory_assignment where model_id = ${id} and source = 'RULE' and object = ${a.object} and record_id = ${a.recordId} and territory_id = ${a.territoryId}`);
        }
      }
      const assigned = [...accountTerritories.values()].filter((v) => v.length).length;
      return { modelId: id, accounts: accountIds.length, assignedAccounts: assigned, unassignedAccounts: accountIds.length - assigned, added: add.length, removed: remove.length };
    });
  }

  /** Event path: place one account, or let a contact/opportunity follow its account, in the active model. */
  async assignRecord(ctx: RequestContext, object: string, record: Record<string, unknown> & { id: string }): Promise<void> {
    const follower = FOLLOWERS.find((x) => x.object === object);
    if (object !== 'company' && !follower) return;
    await this.db.withTenantTx(ctx, async (tx) => {
      const modelId = await this.activeModelId(tx);
      if (!modelId) return;
      const place = async (obj: string, recordId: string, territoryIds: string[]) => {
        await tx.execute(sql`delete from territory_assignment where model_id = ${modelId} and object = ${obj} and record_id = ${recordId} and source = 'RULE'`);
        for (const t of territoryIds) {
          await tx.execute(sql`insert into territory_assignment (tenant_id, model_id, territory_id, object, record_id, source)
            values (${ctx.tenantId}, ${modelId}, ${t}, ${obj}, ${recordId}, 'RULE') on conflict do nothing`);
        }
      };
      let territoryIds: string[] = [];
      if (object === 'company') territoryIds = matchTerritories(await this.nodes(tx, modelId), record).map((n) => n.id);
      else if (follower && typeof record[follower.accountField] === 'string') {
        territoryIds = (await rows<{ territory_id: string }>(
          tx, sql`select territory_id from territory_assignment where model_id = ${modelId} and object = 'company' and record_id = ${record[follower.accountField] as string}`)).map((r) => r.territory_id);
      }
      await place(object, record.id, territoryIds);
      if (object === 'company') {
        const kids = [
          ...(await rows<{ id: string }>(tx, sql`select id from person where company_id = ${record.id} and deleted_at is null`)).map((k) => ({ object: 'person', id: k.id })),
          ...(await rows<{ id: string }>(tx, sql`select id from opportunity where company_id = ${record.id} and deleted_at is null`)).map((k) => ({ object: 'opportunity', id: k.id })),
        ];
        for (const k of kids) await place(k.object, k.id, territoryIds);
      }
    });
  }

  async assignManually(ctx: RequestContext, object: string, recordId: string, territoryId: string): Promise<void> {
    const page = await this.gateway.query(ctx, object, { filter: { id: { eq: recordId } } as Filter, limit: 1 });
    if (!page.rows.length) throw notFound('Record not found');
    await this.db.withTenantTx(ctx, async (tx) => {
      const t = await row<{ model_id: string }>(tx, sql`select model_id from territory where id = ${territoryId} and deleted_at is null`);
      if (!t) throw notFound('Territory not found');
      await tx.execute(sql`insert into territory_assignment (tenant_id, model_id, territory_id, object, record_id, source)
        values (${ctx.tenantId}, ${t.model_id}, ${territoryId}, ${object}, ${recordId}, 'MANUAL')
        on conflict (model_id, object, record_id, territory_id) do update set source = 'MANUAL'`);
    });
  }

  async unassign(ctx: RequestContext, object: string, recordId: string, territoryId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`delete from territory_assignment where object = ${object} and record_id = ${recordId} and territory_id = ${territoryId}`);
    });
  }

  /** Stored territories of a record in the active model. The record must be readable by the caller. */
  async forRecord(ctx: RequestContext, object: string, recordId: string): Promise<TerritoryResolution[]> {
    const page = await this.gateway.query(ctx, object, { filter: { id: { eq: recordId } } as Filter, limit: 1 });
    if (!page.rows.length) throw notFound('Record not found');
    return this.db.withTenantTx(ctx, async (tx) => {
      const modelId = await this.activeModelId(tx);
      if (!modelId) return [];
      const ids = (await rows<{ territory_id: string }>(tx, sql`select territory_id from territory_assignment where model_id = ${modelId} and object = ${object} and record_id = ${recordId}`)).map((r) => r.territory_id);
      return this.describe(tx, modelId, ids);
    });
  }

  private async describe(tx: Tx, modelId: string, ids: string[]): Promise<TerritoryResolution[]> {
    if (!ids.length) return [];
    const byId = new Map((await this.nodes(tx, modelId)).map((n) => [n.id, n]));
    const out: TerritoryResolution[] = [];
    for (const id of ids) {
      const n = byId.get(id);
      if (!n) continue;
      const path: string[] = [];
      for (let cur: TerritoryNode | undefined = n, hops = 0; cur && hops < 64; hops++) {
        path.unshift(cur.name);
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
      const members = await rows<TerritoryMember>(tx, sql`select member_id as "memberId", role from territory_member where territory_id = ${id} order by created_at`);
      out.push({ territoryId: id, name: n.name, path, members });
    }
    return out;
  }

  /** TERRITORY_PORT: resolve by rules for a stored or unsaved record. */
  async resolve(ctx: RequestContext, target: TerritoryTarget): Promise<TerritoryResolution[]> {
    let record = target.record;
    if (!record && target.id) record = (await this.gateway.query(ctx, target.object, { filter: { id: { eq: target.id } } as Filter, limit: 1 })).rows[0];
    if (!record) return [];
    const rec = record;
    return this.db.withTenantTx(ctx, async (tx) => {
      const modelId = await this.activeModelId(tx);
      if (!modelId) return [];
      return this.describe(tx, modelId, matchTerritories(await this.nodes(tx, modelId), rec).map((h) => h.id));
    });
  }

  /** Assignment counts per territory of a model, for the admin tree. */
  async summary(ctx: RequestContext, modelId: string) {
    return this.db.withTenantTx(ctx, (tx) => rows<{ territoryId: string; object: string; count: number }>(
      tx, sql`select territory_id as "territoryId", object, count(*)::int as count from territory_assignment where model_id = ${modelId} group by 1, 2`));
  }
}
