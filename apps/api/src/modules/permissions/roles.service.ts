import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ALL_PERMISSION_FLAGS } from '@kasuwa/shared';
import { z } from 'zod';
import { DbService, row, rows, Tx } from '../../core/db/db.service';
import { RequestContext } from '../../core/request-context/request-context';
import { badRequest, conflict, notFound } from '../security/errors';
import { emitEvent } from '../security/settings.service';

const Tri = z.boolean().nullable();
export const RoleInput = z
  .object({
    label: z.string().trim().min(1).max(80),
    description: z.string().max(500).nullable(),
    canReadAll: z.boolean(),
    canCreateAll: z.boolean(),
    canUpdateAll: z.boolean(),
    canSoftDeleteAll: z.boolean(),
    canDestroyAll: z.boolean(),
    canUpdateSettings: z.boolean(),
    accessAllProgrammes: z.boolean(),
    isDefault: z.boolean(),
    parentRoleId: z.string().uuid().nullable(),
  })
  .partial()
  .strict();

export const ObjectPermissionInput = z.array(z.object({ objectId: z.string().uuid(), canRead: Tri, canCreate: Tri, canUpdate: Tri, canSoftDelete: Tri, canDestroy: Tri })).max(500);
export const FieldPermissionInput = z.array(z.object({ fieldId: z.string().uuid(), canRead: Tri, canUpdate: Tri })).max(2000);

type RoleRow = {
  id: string; label: string; description: string | null; is_editable: boolean; can_read_all: boolean; can_create_all: boolean; can_update_all: boolean;
  can_soft_delete_all: boolean; can_destroy_all: boolean; can_update_settings: boolean; access_all_programmes: boolean; is_default: boolean; parent_role_id: string | null;
};
const present = (r: RoleRow, flags: string[] = []) => ({
  id: r.id, label: r.label, description: r.description, isEditable: r.is_editable,
  canReadAll: r.can_read_all, canCreateAll: r.can_create_all, canUpdateAll: r.can_update_all, canSoftDeleteAll: r.can_soft_delete_all, canDestroyAll: r.can_destroy_all,
  canUpdateSettings: r.can_update_settings, accessAllProgrammes: r.access_all_programmes, isDefault: r.is_default, parentRoleId: r.parent_role_id, flags,
});
const COLS: Record<string, string> = {
  label: 'label', description: 'description', canReadAll: 'can_read_all', canCreateAll: 'can_create_all', canUpdateAll: 'can_update_all', canSoftDeleteAll: 'can_soft_delete_all',
  canDestroyAll: 'can_destroy_all', canUpdateSettings: 'can_update_settings', accessAllProgrammes: 'access_all_programmes', isDefault: 'is_default', parentRoleId: 'parent_role_id',
};

/** True if making `parent` the parent of `role` would create a cycle (parent is the role itself or one of its descendants). */
export function wouldCycle(parentOf: Map<string, string | null>, role: string, parent: string | null): boolean {
  for (let cur = parent, hops = 0; cur; cur = parentOf.get(cur) ?? null, hops++) {
    if (cur === role || hops > 1000) return true;
  }
  return false;
}

export type RoleTreeNode = { id: string; label: string; memberCount: number; children: RoleTreeNode[] };

@Injectable()
export class RolesService {
  constructor(private readonly db: DbService) {}

  async list(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const rs = await rows<RoleRow>(tx, sql`select * from role order by label`);
      const flags = await rows<{ role_id: string; flag: string }>(tx, sql`select role_id, flag from role_permission_flag`);
      return rs.map((r) => present(r, flags.filter((f) => f.role_id === r.id).map((f) => f.flag)));
    });
  }

  async get(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<RoleRow>(tx, sql`select * from role where id = ${id}`);
      if (!r) throw notFound('Role');
      const flags = await rows<{ flag: string }>(tx, sql`select flag from role_permission_flag where role_id = ${id}`);
      const objects = await rows(tx, sql`select object_id as "objectId", can_read as "canRead", can_create as "canCreate", can_update as "canUpdate", can_soft_delete as "canSoftDelete", can_destroy as "canDestroy" from object_permission where role_id = ${id}`);
      const fields = await rows(tx, sql`select field_id as "fieldId", can_read as "canRead", can_update as "canUpdate" from field_permission where role_id = ${id}`);
      return { ...present(r, flags.map((f) => f.flag)), objectPermissions: objects, fieldPermissions: fields };
    });
  }

  /** Role names are what people pick from, so two roles may not share one (ignoring case and spacing). */
  private async assertLabelFree(tx: Tx, label: string, exceptId: string | null): Promise<void> {
    const dup = await row<{ id: string }>(tx, sql`select id from role where lower(btrim(label)) = lower(btrim(${label})) and (${exceptId}::uuid is null or id <> ${exceptId}::uuid) limit 1`);
    if (dup) throw conflict('A role with this name already exists');
  }

  async create(ctx: RequestContext, input: unknown) {
    const p = this.parse(input);
    if (!p.label) throw badRequest('Label is required', [{ field: 'label', message: 'Required' }]);
    const label = p.label;
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.assertLabelFree(tx, label, null);
      if (p.parentRoleId) await this.assertParent(tx, null, p.parentRoleId);
      const r = await row<RoleRow>(
        tx,
        sql`insert into role (tenant_id, universal_id, label, description, can_read_all, can_create_all, can_update_all, can_soft_delete_all, can_destroy_all, can_update_settings, access_all_programmes, is_default, parent_role_id)
          values (${ctx.tenantId}, ${randomUUID()}, ${p.label}, ${p.description ?? null}, ${p.canReadAll ?? false}, ${p.canCreateAll ?? false}, ${p.canUpdateAll ?? false}, ${p.canSoftDeleteAll ?? false},
            ${p.canDestroyAll ?? false}, ${p.canUpdateSettings ?? false}, ${p.accessAllProgrammes ?? false}, ${p.isDefault ?? false}, ${p.parentRoleId ?? null}) returning *`,
      );
      await emitEvent(tx, ctx, 'role.created', { label: p.label }, r!.id);
      return present(r!);
    });
  }

  async update(ctx: RequestContext, id: string, input: unknown) {
    const p = this.parse(input);
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.requireEditable(tx, id);
      if (p.label) await this.assertLabelFree(tx, p.label, id);
      if (p.parentRoleId !== undefined && p.parentRoleId !== null) await this.assertParent(tx, id, p.parentRoleId);
      void cur;
      const sets = Object.entries(p).map(([k, v]) => sql`${sql.raw(COLS[k]!)} = ${v}`);
      if (sets.length) await tx.execute(sql`update role set ${sql.join(sets, sql`, `)}, updated_at = now() where id = ${id}`);
      if (p.isDefault) await tx.execute(sql`update role set is_default = false where is_default and id <> ${id}`);
      await emitEvent(tx, ctx, 'role.updated', { changed: Object.keys(p) }, id);
      const r = await row<RoleRow>(tx, sql`select * from role where id = ${id}`);
      return present(r!);
    });
  }

  async remove(ctx: RequestContext, id: string, replacementRoleId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      await this.requireEditable(tx, id);
      if (id === replacementRoleId) throw badRequest('Choose a different replacement role');
      const rep = await row(tx, sql`select 1 as x from role where id = ${replacementRoleId}`);
      if (!rep) throw badRequest('Unknown replacement role');
      // Members never end up role-less: move them to the replacement first.
      await tx.execute(sql`update role_assignment set role_id = ${replacementRoleId} where role_id = ${id} and not exists (
        select 1 from role_assignment x where x.role_id = ${replacementRoleId} and x.target_type = role_assignment.target_type and x.target_id = role_assignment.target_id)`);
      await tx.execute(sql`update api_key set role_id = ${replacementRoleId} where role_id = ${id}`);
      await tx.execute(sql`update role set parent_role_id = (select parent_role_id from role where id = ${id}) where parent_role_id = ${id}`);
      await tx.execute(sql`delete from role where id = ${id}`);
      await emitEvent(tx, ctx, 'role.deleted', { replacementRoleId }, id);
    });
  }

  async setFlags(ctx: RequestContext, id: string, flags: string[]): Promise<void> {
    const unknown = flags.filter((f) => !(ALL_PERMISSION_FLAGS as string[]).includes(f));
    if (unknown.length) throw badRequest(`Unknown flags: ${unknown.join(', ')}`, [{ field: 'flags', message: 'Unknown flag' }]);
    await this.db.withTenantTx(ctx, async (tx) => {
      await this.requireEditable(tx, id);
      await tx.execute(sql`delete from role_permission_flag where role_id = ${id}`);
      for (const f of new Set(flags)) await tx.execute(sql`insert into role_permission_flag (tenant_id, role_id, flag) values (${ctx.tenantId}, ${id}, ${f})`);
      await emitEvent(tx, ctx, 'role.flags_changed', { flags }, id);
    });
  }

  async setObjectPermissions(ctx: RequestContext, id: string, input: unknown): Promise<void> {
    const list = ObjectPermissionInput.safeParse(input);
    if (!list.success) throw badRequest('Invalid object permissions', list.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    await this.db.withTenantTx(ctx, async (tx) => {
      await this.requireEditable(tx, id);
      await tx.execute(sql`delete from object_permission where role_id = ${id}`);
      for (const o of list.data) {
        if (o.canRead === null && o.canCreate === null && o.canUpdate === null && o.canSoftDelete === null && o.canDestroy === null) continue;
        const ok = await row(tx, sql`select 1 as x from object_metadata where id = ${o.objectId}`);
        if (!ok) throw badRequest('Unknown object');
        await tx.execute(sql`insert into object_permission (tenant_id, role_id, object_id, can_read, can_create, can_update, can_soft_delete, can_destroy)
          values (${ctx.tenantId}, ${id}, ${o.objectId}, ${o.canRead}, ${o.canCreate}, ${o.canUpdate}, ${o.canSoftDelete}, ${o.canDestroy})`);
      }
      await emitEvent(tx, ctx, 'role.object_permissions_changed', {}, id);
    });
  }

  async setFieldPermissions(ctx: RequestContext, id: string, input: unknown): Promise<void> {
    const list = FieldPermissionInput.safeParse(input);
    if (!list.success) throw badRequest('Invalid field permissions', list.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    await this.db.withTenantTx(ctx, async (tx) => {
      await this.requireEditable(tx, id);
      await tx.execute(sql`delete from field_permission where role_id = ${id}`);
      for (const f of list.data) {
        if (f.canRead === null && f.canUpdate === null) continue;
        const ok = await row(tx, sql`select 1 as x from field_metadata where id = ${f.fieldId}`);
        if (!ok) throw badRequest('Unknown field');
        await tx.execute(sql`insert into field_permission (tenant_id, role_id, field_id, can_read, can_update) values (${ctx.tenantId}, ${id}, ${f.fieldId}, ${f.canRead}, ${f.canUpdate})`);
      }
      await emitEvent(tx, ctx, 'role.field_permissions_changed', {}, id);
    });
  }

  /** Role tree for the hierarchy editor. */
  async hierarchy(ctx: RequestContext): Promise<RoleTreeNode[]> {
    const rs = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; label: string; parent_role_id: string | null; members: number }>(
      tx, sql`select r.id, r.label, r.parent_role_id, (select count(*)::int from role_assignment ra where ra.role_id = r.id and ra.target_type = 'member') as members from role r order by r.label`));
    const byId = new Map<string, RoleTreeNode>(rs.map((r) => [r.id, { id: r.id, label: r.label, memberCount: r.members, children: [] }]));
    const roots: RoleTreeNode[] = [];
    for (const r of rs) {
      const n = byId.get(r.id)!;
      const parent = r.parent_role_id ? byId.get(r.parent_role_id) : undefined;
      (parent ? parent.children : roots).push(n);
    }
    return roots;
  }

  async assignPermissionSet(ctx: RequestContext, memberId: string, setId: string, on: boolean): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      if (on) {
        const ok = await row(tx, sql`select 1 as x from permission_set where id = ${setId}`);
        const m = await row(tx, sql`select 1 as x from tenant_member where id = ${memberId}`);
        if (!ok || !m) throw notFound('Permission set or member');
        await tx.execute(sql`insert into permission_set_assignment (tenant_id, permission_set_id, member_id) values (${ctx.tenantId}, ${setId}, ${memberId}) on conflict do nothing`);
      } else {
        await tx.execute(sql`delete from permission_set_assignment where permission_set_id = ${setId} and member_id = ${memberId}`);
      }
    });
  }

  private parse(input: unknown) {
    const r = RoleInput.safeParse(input);
    if (!r.success) throw badRequest('Invalid role', r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    return r.data;
  }

  private async requireEditable(tx: Tx, id: string): Promise<RoleRow> {
    const r = await row<RoleRow>(tx, sql`select * from role where id = ${id}`);
    if (!r) throw notFound('Role');
    if (!r.is_editable) throw conflict('This is a built-in role and cannot be changed');
    return r;
  }

  private async assertParent(tx: Tx, role: string | null, parent: string): Promise<void> {
    const all = await rows<{ id: string; parent_role_id: string | null }>(tx, sql`select id, parent_role_id from role`);
    const map = new Map(all.map((r) => [r.id, r.parent_role_id]));
    if (!map.has(parent)) throw badRequest('Unknown parent role', [{ field: 'parentRoleId', message: 'Unknown role' }]);
    if (role && wouldCycle(map, role, parent)) throw badRequest('That would make the hierarchy loop back on itself', [{ field: 'parentRoleId', message: 'Creates a cycle' }]);
  }
}
