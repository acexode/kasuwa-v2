import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { PermissionFlag } from '@kasuwa/shared';
import { requireFlag } from '../common/foundation';
import { canEditView, canSeeView } from './view-access';
import type { CreateViewInput, FavouriteInput, SharedWith, UpdateViewInput, ViewFieldInput } from './view.schemas';

export type ViewRow = {
  id: string;
  objectId: string;
  name: string;
  type: string;
  icon: string | null;
  position: number;
  visibility: 'PRIVATE' | 'SHARED';
  ownerMemberId: string | null;
  sharedWith: SharedWith;
  filter: Record<string, unknown>;
  sorts: unknown[];
  groupBy: unknown[];
  settings: Record<string, unknown>;
  isDefault: boolean;
  fields: ViewFieldRow[];
};
export type ViewFieldRow = { fieldId: string; position: number; width: number | null; isVisible: boolean; aggregateOp: string | null };

const VIEW_COLS = sql`id, object_id as "objectId", name, type, icon, position, visibility, owner_member_id as "ownerMemberId",
  shared_with as "sharedWith", filter, sorts, group_by as "groupBy", settings, is_default as "isDefault"`;

const json = (v: unknown) => JSON.stringify(v);

/** Default views seeded per object the first time its views are listed. */
export function defaultViewsFor(obj: { apiName: string; labelPlural: string }, fields: { apiName: string; type: string }[]) {
  const views: { name: string; type: 'TABLE' | 'KANBAN'; settings: Record<string, unknown>; groupBy?: unknown[] }[] = [
    { name: `All ${obj.labelPlural.toLowerCase()}`, type: 'TABLE', settings: {} },
  ];
  const stage = fields.find((f) => f.apiName === 'stage' && f.type === 'SELECT');
  if (obj.apiName === 'opportunity' && stage) {
    views.push({ name: 'Pipeline', type: 'KANBAN', settings: { kanbanField: 'stage', kanbanAggregate: { op: 'sum', field: 'amount' } }, groupBy: [{ field: 'stage', order: 'position', hidden: [] }] });
  }
  const status = fields.find((f) => f.apiName === 'status' && f.type === 'SELECT');
  if (obj.apiName === 'task' && status) {
    views.push({ name: 'By status', type: 'KANBAN', settings: { kanbanField: 'status' }, groupBy: [{ field: 'status', order: 'position', hidden: [] }] });
  }
  return views;
}

@Injectable()
export class ViewService {
  constructor(private readonly db: DbService) {}

  private async teamIds(tx: Tx, ctx: RequestContext): Promise<string[]> {
    const r = await rows<{ team_id: string }>(tx, sql`select team_id from team_member where user_id = ${ctx.userId}`);
    return r.map((x) => x.team_id);
  }

  private async withFields(tx: Tx, views: Omit<ViewRow, 'fields'>[]): Promise<ViewRow[]> {
    if (!views.length) return [];
    const ids = views.map((v) => v.id);
    const fr = await rows<ViewFieldRow & { viewId: string }>(
      tx,
      sql`select view_id as "viewId", field_id as "fieldId", position, width, is_visible as "isVisible", aggregate_op as "aggregateOp"
          from view_field where view_id = any(${`{${ids.join(",")}}`}::uuid[]) order by position`,
    );
    return views.map((v) => ({ ...v, fields: fr.filter((f) => f.viewId === v.id).map(({ viewId: _v, ...f }) => f) }));
  }

  /** Shared views across every object, for the settings overview. Personal views are not listed. */
  async overview(ctx: RequestContext) {
    requireFlag(ctx, PermissionFlag.VIEWS);
    return this.db.withTenantTx(ctx, async (tx) => {
      const list = await rows<{ id: string; name: string; type: string; objectApiName: string; objectLabel: string; ownerName: string | null; sharedWith: SharedWith; filter: Record<string, unknown>; sorts: unknown[]; updatedAt: string }>(tx, sql`
        select v.id, v.name, v.type, o.api_name as "objectApiName", o.label_plural as "objectLabel", u.name as "ownerName",
               v.shared_with as "sharedWith", v.filter, v.sorts, v.updated_at as "updatedAt"
        from "view" v join object_metadata o on o.id = v.object_id
        left join tenant_member m on m.id = v.owner_member_id left join "user" u on u.id = m.user_id
        where v.visibility = 'SHARED' order by o.label_plural, v.position, v.created_at`);
      const personal = await row<{ n: number }>(tx, sql`select count(*)::int as n from "view" where visibility = 'PRIVATE'`);
      return { views: list, personalCount: personal?.n ?? 0 };
    });
  }

  async list(ctx: RequestContext, objectId: string): Promise<ViewRow[]> {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.ensureDefaults(tx, ctx, objectId);
      const all = await rows<Omit<ViewRow, 'fields'>>(tx, sql`select ${VIEW_COLS} from "view" where object_id = ${objectId} order by position, created_at`);
      const teams = await this.teamIds(tx, ctx);
      return this.withFields(tx, all.filter((v) => canSeeView(v, ctx, teams)));
    });
  }

  /** Every view the caller may see across all objects (command menu). Seeds nothing. */
  async listAll(ctx: RequestContext): Promise<ViewRow[]> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const all = await rows<Omit<ViewRow, 'fields'>>(tx, sql`select ${VIEW_COLS} from "view" order by object_id, position, created_at`);
      const teams = await this.teamIds(tx, ctx);
      return this.withFields(tx, all.filter((v) => canSeeView(v, ctx, teams)));
    });
  }

  /** Idempotent: an advisory lock serialises concurrent first loads for the same object. */
  private async ensureDefaults(tx: Tx, ctx: RequestContext, objectId: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'views:' + objectId}))`);
    const existing = await row<{ n: number }>(tx, sql`select count(*)::int as n from "view" where object_id = ${objectId}`);
    if (existing && existing.n > 0) return;
    const obj = await row<{ apiName: string; labelPlural: string }>(tx, sql`select api_name as "apiName", label_plural as "labelPlural" from object_metadata where id = ${objectId}`);
    if (!obj) throw new NotFoundException('Object not found');
    const fields = await rows<{ apiName: string; type: string }>(tx, sql`select api_name as "apiName", type from field_metadata where object_id = ${objectId} and is_active`);
    let pos = 0;
    for (const v of defaultViewsFor(obj, fields)) {
      await tx.execute(sql`insert into "view" (tenant_id, object_id, name, type, position, visibility, settings, group_by, is_default)
        values (${ctx.tenantId}, ${objectId}, ${v.name}, ${v.type}, ${pos++}, 'SHARED', ${json(v.settings)}::jsonb, ${json(v.groupBy ?? [])}::jsonb, true)`);
    }
  }

  private async load(tx: Tx, id: string): Promise<ViewRow> {
    const v = await row<Omit<ViewRow, 'fields'>>(tx, sql`select ${VIEW_COLS} from "view" where id = ${id}`);
    if (!v) throw new NotFoundException('View not found');
    return (await this.withFields(tx, [v]))[0]!;
  }

  async get(ctx: RequestContext, id: string): Promise<ViewRow> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const v = await this.load(tx, id);
      if (!canSeeView(v, ctx, await this.teamIds(tx, ctx))) throw new NotFoundException('View not found');
      return v;
    });
  }

  private async replaceFields(tx: Tx, ctx: RequestContext, viewId: string, fields: ViewFieldInput[]) {
    await tx.execute(sql`delete from view_field where view_id = ${viewId}`);
    for (const f of fields) {
      await tx.execute(sql`insert into view_field (tenant_id, view_id, field_id, position, width, is_visible, aggregate_op)
        values (${ctx.tenantId}, ${viewId}, ${f.fieldId}, ${f.position}, ${f.width ?? null}, ${f.isVisible}, ${f.aggregateOp ?? null})`);
    }
  }

  async create(ctx: RequestContext, input: CreateViewInput): Promise<ViewRow> {
    if (input.visibility === 'SHARED' && !ctx.permissionFlags.has('VIEWS')) throw new ForbiddenException('Creating shared views requires the VIEWS permission');
    return this.db.withTenantTx(ctx, (tx) => this.createInTx(tx, ctx, input));
  }

  /** The insert itself, for callers that already hold a transaction (app installs apply views inside theirs). No permission check. */
  async createInTx(tx: Tx, ctx: RequestContext, input: CreateViewInput): Promise<ViewRow> {
    const pos = await row<{ p: number }>(tx, sql`select coalesce(max(position), -1) + 1 as p from "view" where object_id = ${input.objectId}`);
    const created = await row<{ id: string }>(
      tx,
      sql`insert into "view" (tenant_id, object_id, name, type, icon, position, visibility, owner_member_id, shared_with, filter, sorts, group_by, settings)
        values (${ctx.tenantId}, ${input.objectId}, ${input.name}, ${input.type}, ${input.icon ?? null}, ${pos?.p ?? 0}, ${input.visibility}, ${ctx.memberId},
          ${json(input.sharedWith ?? { roles: [], teams: [], programmes: [] })}::jsonb, ${json(input.filter)}::jsonb, ${json(input.sorts)}::jsonb,
          ${json(input.groupBy)}::jsonb, ${json(input.settings)}::jsonb) returning id`,
    );
    if (input.fields) await this.replaceFields(tx, ctx, created!.id, input.fields);
    return this.load(tx, created!.id);
  }

  /** Replaces an existing view's definition inside the caller's transaction (no ownership rules: used by app upgrades). */
  async replaceInTx(tx: Tx, ctx: RequestContext, id: string, input: CreateViewInput): Promise<void> {
    await tx.execute(sql`update "view" set name = ${input.name}, type = ${input.type}, icon = ${input.icon ?? null}, filter = ${json(input.filter)}::jsonb,
      sorts = ${json(input.sorts)}::jsonb, group_by = ${json(input.groupBy)}::jsonb, settings = ${json(input.settings)}::jsonb, updated_at = now() where id = ${id}`);
    if (input.fields) await this.replaceFields(tx, ctx, id, input.fields);
  }

  async removeInTx(tx: Tx, id: string): Promise<void> {
    await tx.execute(sql`delete from "view" where id = ${id}`);
  }

  async update(ctx: RequestContext, id: string, input: UpdateViewInput): Promise<ViewRow> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.load(tx, id);
      if (!canSeeView(cur, ctx, await this.teamIds(tx, ctx))) throw new NotFoundException('View not found');
      if (!canEditView(cur, ctx)) throw new ForbiddenException('You cannot edit this view');
      if (input.visibility === 'SHARED' && cur.visibility === 'PRIVATE' && !ctx.permissionFlags.has('VIEWS')) throw new ForbiddenException('Sharing views requires the VIEWS permission');
      const n = { ...cur, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) } as ViewRow & UpdateViewInput;
      await tx.execute(sql`update "view" set name = ${n.name}, type = ${n.type}, icon = ${n.icon ?? null}, visibility = ${n.visibility},
        shared_with = ${json(n.sharedWith)}::jsonb, filter = ${json(n.filter)}::jsonb, sorts = ${json(n.sorts)}::jsonb,
        group_by = ${json(n.groupBy)}::jsonb, settings = ${json(n.settings)}::jsonb, updated_at = now() where id = ${id}`);
      if (input.fields) await this.replaceFields(tx, ctx, id, input.fields);
      return this.load(tx, id);
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.load(tx, id);
      if (!canEditView(cur, ctx)) throw new ForbiddenException('You cannot delete this view');
      const left = await row<{ n: number }>(tx, sql`select count(*)::int as n from "view" where object_id = ${cur.objectId} and id <> ${id}`);
      if (!left || left.n === 0) throw new ForbiddenException('An object must keep at least one view');
      await tx.execute(sql`delete from "view" where id = ${id}`);
    });
  }

  /** Duplicates are private to the duplicating member until they choose to share them. */
  async duplicate(ctx: RequestContext, id: string): Promise<ViewRow> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.load(tx, id);
      if (!canSeeView(cur, ctx, await this.teamIds(tx, ctx))) throw new NotFoundException('View not found');
      const pos = await row<{ p: number }>(tx, sql`select coalesce(max(position), -1) + 1 as p from "view" where object_id = ${cur.objectId}`);
      const created = await row<{ id: string }>(
        tx,
        sql`insert into "view" (tenant_id, object_id, name, type, icon, position, visibility, owner_member_id, shared_with, filter, sorts, group_by, settings)
          values (${ctx.tenantId}, ${cur.objectId}, ${cur.name + ' (copy)'}, ${cur.type}, ${cur.icon}, ${pos?.p ?? 0}, 'PRIVATE', ${ctx.memberId},
            '{"roles":[],"teams":[],"programmes":[]}'::jsonb, ${json(cur.filter)}::jsonb, ${json(cur.sorts)}::jsonb, ${json(cur.groupBy)}::jsonb, ${json(cur.settings)}::jsonb)
          returning id`,
      );
      await this.replaceFields(tx, ctx, created!.id, cur.fields.map((f) => ({ ...f })));
      return this.load(tx, created!.id);
    });
  }

  async reorder(ctx: RequestContext, ids: string[]): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      for (let i = 0; i < ids.length; i++) await tx.execute(sql`update "view" set position = ${i} where id = ${ids[i]!}`);
    });
  }

  // ---- favourites (per member) ----
  async listFavourites(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) =>
      rows(tx, sql`select id, kind, object_id as "objectId", record_id as "recordId", view_id as "viewId", folder, position
        from favourite where member_id = ${ctx.memberId} order by position, created_at`),
    );
  }

  async addFavourite(ctx: RequestContext, input: FavouriteInput) {
    if (!ctx.memberId) throw new ForbiddenException('Favourites need a workspace member');
    return this.db.withTenantTx(ctx, async (tx) => {
      const pos = await row<{ p: number }>(tx, sql`select coalesce(max(position), -1) + 1 as p from favourite where member_id = ${ctx.memberId}`);
      const isView = input.kind === 'VIEW';
      const res = await row<{ id: string }>(
        tx,
        sql`insert into favourite (tenant_id, member_id, kind, object_id, record_id, view_id, folder, position)
          values (${ctx.tenantId}, ${ctx.memberId}, ${input.kind}, ${isView ? null : input.objectId}, ${isView ? null : input.recordId}, ${isView ? input.viewId : null}, ${input.folder ?? null}, ${pos?.p ?? 0})
          on conflict do nothing returning id`,
      );
      return res ?? null;
    });
  }

  async removeFavourite(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from favourite where id = ${id} and member_id = ${ctx.memberId}`));
  }

  async reorderFavourites(ctx: RequestContext, ids: string[]): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      for (let i = 0; i < ids.length; i++) await tx.execute(sql`update favourite set position = ${i} where id = ${ids[i]!} and member_id = ${ctx.memberId}`);
    });
  }
}
