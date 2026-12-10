import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows } from '../../core/db/db.service';
import { RequestContext } from '../../core/request-context/request-context';
import { badRequest, conflict, forbidden, notFound } from '../security/errors';
import { emitEvent } from '../security/settings.service';
import { RuleCompileError, RuleNode } from './rls/compiler';
import { PathHopConfig, RlsSyncService } from './rls/rls-sync.service';

export const ShareInput = z.object({
  objectId: z.string().uuid(),
  recordId: z.string().uuid(),
  granteeType: z.enum(['member', 'team', 'role']),
  granteeId: z.string().uuid(),
  access: z.enum(['none', 'read', 'edit', 'full']),
  reason: z.enum(['owner', 'manual', 'rule']).default('manual'),
});

export const PathInput = z.object({
  objectId: z.string().uuid(),
  label: z.string().max(80).default(''),
  chain: z.array(z.object({ fromField: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/), toObject: z.string().regex(/^[a-z][a-zA-Z0-9]*$/) })).min(1).max(3),
});

/** Detects a cycle in the "object A grants through object B" graph (Postgres would raise infinite policy recursion). */
export function pathGraphHasCycle(edges: [string, string][]): boolean {
  const adj = new Map<string, string[]>();
  for (const [a, b] of edges) adj.set(a, [...(adj.get(a) ?? []), b]);
  const state = new Map<string, 1 | 2>();
  const visit = (n: string): boolean => {
    if (state.get(n) === 1) return true;
    if (state.get(n) === 2) return false;
    state.set(n, 1);
    for (const m of adj.get(n) ?? []) if (visit(m)) return true;
    state.set(n, 2);
    return false;
  };
  return [...adj.keys()].some(visit);
}

@Injectable()
export class AccessService {
  constructor(
    private readonly db: DbService,
    private readonly sync: RlsSyncService,
  ) {}

  // --- row-level rules ----------------------------------------------------------
  async listRules(ctx: RequestContext, objectId?: string) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, objectId
      ? sql`select id, role_id as "roleId", object_id as "objectId", predicate from row_level_rule where object_id = ${objectId}`
      : sql`select id, role_id as "roleId", object_id as "objectId", predicate from row_level_rule`));
  }

  /** Validates, saves and compiles the rule into RLS. A rule that does not compile is never saved. */
  async setRule(ctx: RequestContext, input: { roleId: string; objectId: string; predicate: RuleNode }) {
    try {
      await this.sync.validatePredicate(ctx.tenantId, input.objectId, input.predicate);
    } catch (e) {
      if (e instanceof RuleCompileError) throw badRequest(e.message, [{ field: 'predicate', message: e.message }]);
      throw e;
    }
    await this.db.withTenantTx(ctx, async (tx) => {
      const ok = await row(tx, sql`select 1 as x from role where id = ${input.roleId}`);
      if (!ok) throw badRequest('Unknown role');
      await tx.execute(sql`insert into row_level_rule (tenant_id, role_id, object_id, predicate) values (${ctx.tenantId}, ${input.roleId}, ${input.objectId}, ${JSON.stringify(input.predicate)}::jsonb)
        on conflict (role_id, object_id) do update set predicate = excluded.predicate, updated_at = now()`);
      await emitEvent(tx, ctx, 'row_rule.set', { roleId: input.roleId, objectId: input.objectId });
    });
    await this.resync(ctx, input.objectId);
  }

  async deleteRule(ctx: RequestContext, id: string): Promise<void> {
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ object_id: string }>(tx, sql`delete from row_level_rule where id = ${id} returning object_id`));
    if (!r) throw notFound('Rule');
    await this.resync(ctx, r.object_id);
  }

  async setPrivate(ctx: RequestContext, objectId: string, isPrivate: boolean): Promise<void> {
    const r = await this.db.withTenantTx(ctx, (tx) => row(tx, sql`update object_metadata set is_private = ${isPrivate}, updated_at = now() where id = ${objectId} returning id`));
    if (!r) throw notFound('Object');
    await this.resync(ctx, objectId);
  }

  async listObjects(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, api_name as "apiName", label_plural as "labelPlural", is_private as "isPrivate", is_custom as "isCustom" from object_metadata where is_active order by label_plural`));
  }

  // --- access paths --------------------------------------------------------------
  async listPaths(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, object_id as "objectId", label, chain from access_path order by created_at`));
  }

  async createPath(ctx: RequestContext, input: unknown) {
    const p = PathInput.safeParse(input);
    if (!p.success) throw badRequest('Invalid access path', p.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const id = await this.db.withTenantTx(ctx, async (tx) => {
      const names = await rows<{ id: string; api_name: string }>(tx, sql`select id, api_name from object_metadata`);
      const byName = new Map(names.map((n) => [n.api_name, n.id]));
      const from = names.find((n) => n.id === p.data.objectId);
      if (!from) throw notFound('Object');
      for (const hop of p.data.chain) if (!byName.has(hop.toObject)) throw badRequest(`Unknown object "${hop.toObject}"`);
      const existing = await rows<{ object_id: string; chain: PathHopConfig[] }>(tx, sql`select object_id, chain from access_path`);
      const edges: [string, string][] = [];
      const addEdges = (objId: string, chain: PathHopConfig[]) => {
        let cur = objId;
        for (const h of chain) {
          const next = byName.get(h.toObject)!;
          edges.push([cur, next]);
          cur = next;
        }
      };
      existing.forEach((e) => addEdges(e.object_id, e.chain));
      addEdges(p.data.objectId, p.data.chain);
      if (pathGraphHasCycle(edges)) throw conflict('That path would make two objects grant access to each other');
      const r = await row<{ id: string }>(tx, sql`insert into access_path (id, tenant_id, object_id, label, chain) values (${randomUUID()}, ${ctx.tenantId}, ${p.data.objectId}, ${p.data.label}, ${JSON.stringify(p.data.chain)}::jsonb) returning id`);
      return r!.id;
    });
    try {
      await this.resync(ctx, p.data.objectId);
    } catch (e) {
      // Do not leave a path behind that cannot compile (bad field name, etc.).
      await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from access_path where id = ${id}`));
      if (e instanceof RuleCompileError) throw badRequest(e.message, [{ field: 'chain', message: e.message }]);
      throw e;
    }
    return { id };
  }

  async deletePath(ctx: RequestContext, id: string): Promise<void> {
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ object_id: string }>(tx, sql`delete from access_path where id = ${id} returning object_id`));
    if (!r) throw notFound('Path');
    await this.resync(ctx, r.object_id);
  }

  // --- record sharing --------------------------------------------------------------
  async listShares(ctx: RequestContext, objectId: string, recordId: string) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, grantee_type as "granteeType", grantee_id as "granteeId", access, reason, created_at as "createdAt" from record_share where object_id = ${objectId} and record_id = ${recordId} and access <> 'none'`));
  }

  /** Granting requires full access to the record (checked by RLS: the share rank, or an update the caller can actually make). */
  async share(ctx: RequestContext, input: unknown) {
    const p = ShareInput.safeParse(input);
    if (!p.success) throw badRequest('Invalid share', p.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const s = p.data;
    return this.db.withTenantTx(ctx, async (tx) => {
      const obj = await row<{ table_name: string; storage: string }>(tx, sql`select table_name, storage from object_metadata where id = ${s.objectId}`);
      if (!obj) throw notFound('Object');
      const table = obj.storage === 'generic' ? 'custom_record' : obj.table_name;
      // Visible to the caller (through RLS) and editable by them; otherwise they could share what they cannot touch.
      const editable = await row(tx, sql.raw(`select 1 as x from "${table}" where id = '${s.recordId}'::uuid for update`)).catch(() => undefined);
      if (!editable) throw forbidden('You do not have access to share that record');
      const rank = await row<{ r: number }>(tx, sql`select kasuwa_share_rank(${s.objectId}, ${s.recordId}) as r`);
      const canShare = ctx.permissionFlags.has('SECURITY') || (rank?.r ?? 0) >= 3 || (await this.isOwner(tx, table, s.recordId, ctx));
      if (!canShare) throw forbidden('Only the owner or someone with full access can share this record');
      const check = s.granteeType === 'member' ? sql`select 1 as x from tenant_member where id = ${s.granteeId}` : s.granteeType === 'team' ? sql`select 1 as x from team where id = ${s.granteeId}` : sql`select 1 as x from role where id = ${s.granteeId}`;
      if (!(await row(tx, check))) throw badRequest('Unknown recipient');
      const r = await row<{ id: string }>(
        tx,
        sql`insert into record_share (tenant_id, object_id, record_id, grantee_type, grantee_id, access, reason, created_by)
          values (${ctx.tenantId}, ${s.objectId}, ${s.recordId}, ${s.granteeType}, ${s.granteeId}, ${s.access}, ${s.reason}, ${ctx.memberId})
          on conflict (object_id, record_id, grantee_type, grantee_id) do update set access = excluded.access, reason = excluded.reason returning id`,
      );
      await emitEvent(tx, ctx, 'record.shared', { objectId: s.objectId, recordId: s.recordId, granteeType: s.granteeType, granteeId: s.granteeId, access: s.access }, s.recordId);
      return { id: r!.id };
    });
  }

  async unshare(ctx: RequestContext, shareId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<{ record_id: string }>(tx, sql`delete from record_share where id = ${shareId} returning record_id`);
      if (!r) throw notFound('Share');
      await emitEvent(tx, ctx, 'record.unshared', {}, r.record_id);
    });
  }

  private async isOwner(tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0], table: string, recordId: string, ctx: RequestContext): Promise<boolean> {
    if (!ctx.memberId) return false;
    const cols = await rows<{ column_name: string }>(tx, sql`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table} and column_name = 'owner_id'`);
    if (cols.length === 0) {
      const c = await row(tx, sql.raw(`select 1 as x from "${table}" where id = '${recordId}'::uuid and created_by->>'memberId' = '${ctx.memberId}'`));
      return !!c;
    }
    return !!(await row(tx, sql.raw(`select 1 as x from "${table}" where id = '${recordId}'::uuid and owner_id = '${ctx.memberId}'::uuid`)));
  }

  private async resync(ctx: RequestContext, objectId: string): Promise<void> {
    await this.sync.syncObject(ctx.tenantId, objectId);
  }
}
