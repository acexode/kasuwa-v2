import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  ALL_PERMISSION_FLAGS, MEMBER_DEFAULT_FLAGS, OBJECT_ACTIONS, uuidv5, uuidv7,
  type ObjectAction, type PermissionFlagName,
} from '@kasuwa/shared';
import { DbService, rows, Tx } from '../db/db.service';
import { forbidden, notFound } from '../http/problem';
import { MetadataService } from '../metadata/metadata.service';
import type { MetadataIndex, ObjectMeta } from '../metadata/metadata.types';
import type { RequestContext } from '../request-context/request-context';

type RoleRow = {
  id: string; can_read_all: boolean; can_create_all: boolean; can_update_all: boolean; can_soft_delete_all: boolean;
  can_destroy_all: boolean; can_update_settings: boolean; access_all_programmes: boolean;
};
type ObjPermRow = { role_id: string; object_id: string; can_read: boolean | null; can_create: boolean | null; can_update: boolean | null; can_soft_delete: boolean | null; can_destroy: boolean | null };
type FieldPermRow = { role_id: string; field_id: string; can_read: boolean | null; can_update: boolean | null };

type Grants = { roles: RoleRow[]; objPerms: Map<string, ObjPermRow>; fieldPerms: Map<string, FieldPermRow> };
export type ObjectAccess = Record<ObjectAction, boolean>;

const ROLE_COL: Record<ObjectAction, keyof RoleRow> = {
  read: 'can_read_all', create: 'can_create_all', update: 'can_update_all', softDelete: 'can_soft_delete_all', destroy: 'can_destroy_all',
};
const PERM_COL: Record<ObjectAction, keyof ObjPermRow> = {
  read: 'can_read', create: 'can_create', update: 'can_update', softDelete: 'can_soft_delete', destroy: 'can_destroy',
};

export const ADMIN_ROLE_UID = uuidv5('role:admin');
export const MEMBER_ROLE_UID = uuidv5('role:member');

export type ActorGrants = { roleIds: string[]; flags: Set<string>; accessAllProgrammes: boolean; canUpdateSettings: boolean };

@Injectable()
export class PermissionService {
  // Results are cached per request: one RequestContext object per request.
  private readonly cache = new WeakMap<RequestContext, Promise<Grants>>();

  constructor(
    private readonly dbs: DbService,
    private readonly metadata: MetadataService,
  ) {}

  // ---- role seeding and loading ----------------------------------------------

  /** Creates the Admin and Member roles for a new tenant. Returns their ids. */
  async seedDefaultRoles(tx: Tx, tenantId: string): Promise<{ adminRoleId: string; memberRoleId: string }> {
    const adminRoleId = uuidv7();
    const memberRoleId = uuidv7();
    await tx.execute(sql`insert into role (id, tenant_id, universal_id, label, description, is_editable, can_read_all, can_create_all,
        can_update_all, can_soft_delete_all, can_destroy_all, can_update_settings, access_all_programmes, is_default)
      values (${adminRoleId}, ${tenantId}, ${ADMIN_ROLE_UID}, 'Admin', 'Full access to everything in the tenant', false, true, true, true, true, true, true, true, false),
             (${memberRoleId}, ${tenantId}, ${MEMBER_ROLE_UID}, 'Member', 'Create and edit records; no settings access', true, true, true, true, true, false, false, false, true)`);
    for (const flag of ALL_PERMISSION_FLAGS) {
      await tx.execute(sql`insert into role_permission_flag (tenant_id, role_id, flag) values (${tenantId}, ${adminRoleId}, ${flag})`);
    }
    for (const flag of MEMBER_DEFAULT_FLAGS) {
      await tx.execute(sql`insert into role_permission_flag (tenant_id, role_id, flag) values (${tenantId}, ${memberRoleId}, ${flag})`);
    }
    return { adminRoleId, memberRoleId };
  }

  async assignRole(tx: Tx, tenantId: string, roleId: string, targetType: string, targetId: string): Promise<void> {
    await tx.execute(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${tenantId}, ${roleId}, ${targetType}, ${targetId})
      on conflict do nothing`);
  }

  /** Roles, flags and programme reach of one actor (member, api key, ...). Used by guards to build the RequestContext. */
  async loadActorGrants(tx: Tx, tenantId: string, targetType: string, targetId: string): Promise<ActorGrants> {
    const roles = await rows<RoleRow>(tx, sql`select r.* from role r join role_assignment a on a.role_id = r.id
      where a.tenant_id = ${tenantId} and a.target_type = ${targetType} and a.target_id = ${targetId}`);
    const roleIds = roles.map((r) => r.id);
    const flags = new Set<string>();
    if (roleIds.length) {
      const f = await rows<{ flag: string }>(tx, sql`select distinct flag from role_permission_flag where role_id = any(${`{${roleIds.join(',')}}`}::uuid[])`);
      f.forEach((x) => flags.add(x.flag));
    }
    return {
      roleIds,
      flags,
      accessAllProgrammes: roles.some((r) => r.access_all_programmes),
      canUpdateSettings: roles.some((r) => r.can_update_settings),
    };
  }

  // ---- flags -----------------------------------------------------------------

  hasFlag(ctx: RequestContext, flag: PermissionFlagName | string): boolean {
    return ctx.permissionFlags.has(flag);
  }

  assertFlag(ctx: RequestContext, flag: PermissionFlagName | string): void {
    if (!this.hasFlag(ctx, flag)) throw forbidden(`Missing permission: ${flag}`);
  }

  // ---- object / field access --------------------------------------------------

  private isFullAccess(ctx: RequestContext): boolean {
    return ctx.actor.type === 'system';
  }

  /** Loads this request's role grants. `TenantGuard` calls it so later calls never need a second connection. */
  prime(ctx: RequestContext): Promise<void> {
    return this.grants(ctx).then(() => undefined);
  }

  private grants(ctx: RequestContext, tx?: Tx): Promise<Grants> {
    let p = this.cache.get(ctx);
    if (!p) {
      p = this.loadGrants(ctx, tx);
      this.cache.set(ctx, p);
      p.catch(() => this.cache.delete(ctx));
    }
    return p;
  }

  private async loadGrants(ctx: RequestContext, tx?: Tx): Promise<Grants> {
    const run = async (t: Tx): Promise<Grants> => {
      if (!ctx.roleIds.length) return { roles: [], objPerms: new Map(), fieldPerms: new Map() };
      const ids = `{${ctx.roleIds.join(',')}}`;
      const roles = await rows<RoleRow>(t, sql`select * from role where id = any(${ids}::uuid[])`);
      const op = await rows<ObjPermRow>(t, sql`select * from object_permission where role_id = any(${ids}::uuid[])`);
      const fp = await rows<FieldPermRow>(t, sql`select * from field_permission where role_id = any(${ids}::uuid[])`);
      return {
        roles,
        objPerms: new Map(op.map((r) => [`${r.role_id}|${r.object_id}`, r])),
        fieldPerms: new Map(fp.map((r) => [`${r.role_id}|${r.field_id}`, r])),
      };
    };
    return tx ? run(tx) : this.dbs.withTenantTx(ctx, run);
  }

  private async objectMeta(ctx: RequestContext, object: string, tx?: Tx): Promise<{ idx: MetadataIndex; obj: ObjectMeta }> {
    const idx = await this.metadata.index(ctx.tenantId, tx);
    const obj = idx.object(object);
    if (!obj || !obj.isActive) throw notFound(`Unknown object "${object}"`);
    return { idx, obj };
  }

  private roleAccess(g: Grants, role: RoleRow, objectId: string, action: ObjectAction): boolean {
    const override = g.objPerms.get(`${role.id}|${objectId}`)?.[PERM_COL[action]] as boolean | null | undefined;
    return override ?? (role[ROLE_COL[action]] as boolean);
  }

  async objectAccess(ctx: RequestContext, object: string, tx?: Tx): Promise<ObjectAccess> {
    if (this.isFullAccess(ctx)) return { read: true, create: true, update: true, softDelete: true, destroy: true };
    const { obj } = await this.objectMeta(ctx, object, tx);
    const g = await this.grants(ctx, tx);
    const out = {} as ObjectAccess;
    for (const a of OBJECT_ACTIONS) out[a] = g.roles.some((r) => this.roleAccess(g, r, obj.id, a));
    return out;
  }

  /** The caller's effective access to every active object, for hiding UI actions they cannot run. */
  async accessMap(ctx: RequestContext): Promise<Record<string, ObjectAccess>> {
    const idx = await this.metadata.index(ctx.tenantId);
    const out: Record<string, ObjectAccess> = {};
    for (const o of idx.objects) if (o.isActive) out[o.apiName] = await this.objectAccess(ctx, o.apiName);
    return out;
  }

  async assertObject(ctx: RequestContext, object: string, action: ObjectAction, tx?: Tx): Promise<void> {
    const access = await this.objectAccess(ctx, object, tx);
    if (!access[action]) throw forbidden(`You cannot ${action} ${object} records`);
  }

  private async fieldSet(ctx: RequestContext, object: string, kind: 'can_read' | 'can_update', tx?: Tx): Promise<Set<string>> {
    const { obj } = await this.objectMeta(ctx, object, tx);
    if (this.isFullAccess(ctx)) return new Set(obj.fields.map((f) => f.apiName));
    const g = await this.grants(ctx, tx);
    const action: ObjectAction = kind === 'can_read' ? 'read' : 'update';
    const out = new Set<string>();
    for (const f of obj.fields) {
      const ok = g.roles.some((r) => this.roleAccess(g, r, obj.id, action) && (g.fieldPerms.get(`${r.id}|${f.id}`)?.[kind] ?? true));
      if (ok) out.add(f.apiName);
    }
    return out;
  }

  /** Field api names the caller may read on `object` (empty when the object itself is unreadable). */
  readableFields(ctx: RequestContext, object: string, tx?: Tx): Promise<Set<string>> {
    return this.fieldSet(ctx, object, 'can_read', tx);
  }

  /** Field api names the caller may write on `object`. */
  updatableFields(ctx: RequestContext, object: string, tx?: Tx): Promise<Set<string>> {
    return this.fieldSet(ctx, object, 'can_update', tx);
  }

  /** Drops keys the caller cannot read. `id` is always kept. */
  stripUnreadable<T extends Record<string, unknown>>(readable: Set<string>, record: T): Partial<T> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(record)) if (k === 'id' || readable.has(k)) out[k] = v;
    return out as Partial<T>;
  }
}
