import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ALL_PERMISSION_FLAGS, optionsSchemaFor, parseFieldSettings, uuidv5, uuidv7, type FieldType } from '@kasuwa/shared';
import { BASE_FIELDS } from '../../../core/metadata/standard-objects';
import { diffManifests, type AppManifest, type ManifestChange, type ManifestDiff } from '@kasuwa/shared/app-manifest';
import { row, rows, type Tx } from '../../../core/db/db.service';
import type { RequestContext } from '../../../core/request-context/request-context';
import { APPS_COLLECTION_HANDLERS, type CollectionSyncHandler } from '../ports';
import { AppsError } from '../errors';

/** Flags an app role may never hold, whatever its manifest asks for. */
export const FORBIDDEN_APP_FLAGS = new Set(['IMPERSONATE', 'IMPERSONATE_ACROSS_PROGRAMMES', 'SSO_BYPASS', 'SECURITY', 'ROLES', 'BILLING', 'APPLICATIONS', 'WORKSPACE_MEMBERS']);

type Scope = { ctx: RequestContext; installationId: string; appSlug: string };
type Item = Record<string, unknown>;

/** Dependency order for creates; deletes run in reverse. */
const ORDER = [
  'objects', 'objects.fields', 'fieldExtensions', 'role', 'variables', 'serverVariables', 'logicFunctions', 'frontComponents',
  'views', 'pageLayouts', 'navigationItems', 'commandItems', 'skills', 'agents', 'messagingProviders', 'webhooks',
];
const rank = (c: string) => { const i = ORDER.indexOf(c); return i < 0 ? ORDER.length : i; };

export class DestructiveChangeError extends AppsError {
  constructor(readonly diff: ManifestDiff) {
    super('destructive_change', 'This change removes data definitions and needs confirmation', 409);
  }
}

/**
 * Applies a manifest to a tenant by universal id: creates what is new, updates what changed, prunes what the
 * manifest no longer lists. Metadata-engine collections are written directly; others go to registered handlers
 * and are always recorded in `app_installed_item` so function code, front components and variables can be loaded.
 */
@Injectable()
export class ManifestSyncService {
  constructor(@Optional() @Inject(APPS_COLLECTION_HANDLERS) private readonly handlers: CollectionSyncHandler[] = []) {}

  plan(prev: AppManifest | null, next: AppManifest | null): ManifestDiff {
    return diffManifests(prev, next);
  }

  async apply(tx: Tx, scope: Scope, prev: AppManifest | null, next: AppManifest | null, opts: { allowDestructive: boolean }): Promise<ManifestDiff> {
    const diff = this.plan(prev, next);
    if (diff.hasDestructive && !opts.allowDestructive) throw new DestructiveChangeError(diff);
    const ctx = { prev, next, scope };
    const creates = diff.changes.filter((c) => c.op !== 'delete').sort((a, b) => rank(a.collection) - rank(b.collection));
    const deletes = diff.changes.filter((c) => c.op === 'delete').sort((a, b) => rank(b.collection) - rank(a.collection));
    for (const change of [...deletes, ...creates]) await this.applyOne(tx, ctx, change);
    return diff;
  }

  private itemFor(m: AppManifest | null, change: ManifestChange): Item | null {
    if (!m) return null;
    if (change.collection === 'role') return (m.role as Item | undefined) ?? null;
    if (change.collection === 'objects.fields') {
      for (const o of m.objects) { const f = o.fields.find((x) => x.universalId === change.universalId); if (f) return { ...f, __objectUniversalId: o.universalId, __objectApiName: o.apiName, __position: o.fields.indexOf(f) }; }
      return null;
    }
    return ((m as unknown as Record<string, Item[]>)[change.collection] ?? []).find((i) => i.universalId === change.universalId) ?? null;
  }

  private async applyOne(tx: Tx, c: { prev: AppManifest | null; next: AppManifest | null; scope: Scope }, change: ManifestChange): Promise<void> {
    const { scope } = c;
    const item = change.op === 'delete' ? this.itemFor(c.prev, change) : this.itemFor(c.next, change);
    let refId: string | undefined;
    switch (change.collection) {
      case 'objects': refId = await this.syncObject(tx, scope, change, item, c.next); break;
      case 'objects.fields': refId = await this.syncField(tx, scope, change, item, null); break;
      case 'fieldExtensions': refId = await this.syncField(tx, scope, change, item ? { ...(item.field as Item), universalId: item.universalId, __targetObject: item.targetObject } : null, String((item as Item | null)?.targetObject ?? '')); break;
      case 'role': refId = await this.syncRole(tx, scope, change, item, c.next); break;
      default: {
        for (const h of this.handlers) if (h.collections.includes(change.collection)) {
          const out = await h.apply(tx, scope, change, item);
          if (out && out.refId) refId = out.refId;
        }
      }
    }
    // Fields and the role live in their own tables but are tracked too, so prune can find them.
    if (change.op === 'delete') {
      await tx.execute(sql`delete from app_installed_item where installation_id = ${scope.installationId} and collection = ${change.collection} and universal_id = ${change.universalId}`);
    } else {
      await tx.execute(sql`insert into app_installed_item (tenant_id, installation_id, collection, universal_id, ref_id, data)
        values (${scope.ctx.tenantId}, ${scope.installationId}, ${change.collection}, ${change.universalId}, ${refId ?? null}, ${JSON.stringify(item)}::jsonb)
        on conflict (installation_id, collection, universal_id) do update set ref_id = coalesce(excluded.ref_id, app_installed_item.ref_id), data = excluded.data, updated_at = now()`);
    }
  }

  // ---- objects ----

  private async syncObject(tx: Tx, scope: Scope, change: ManifestChange, o: Item | null, next: AppManifest | null): Promise<string | undefined> {
    const t = scope.ctx.tenantId;
    if (change.op === 'delete') {
      await tx.execute(sql`delete from object_metadata where tenant_id = ${t} and universal_id = ${change.universalId} and is_custom`);
      return undefined;
    }
    if (!o) return undefined;
    const apiName = String(o.apiName);
    const labelField = (o.labelIdentifierField as string | undefined) ?? 'name';
    const clash = await row<{ universal_id: string }>(tx, sql`select universal_id from object_metadata where tenant_id = ${t} and api_name = ${apiName} and universal_id <> ${change.universalId}`);
    if (clash) throw new AppsError('object_conflict', `An object named "${apiName}" already exists and is not owned by this app`, 409);
    const res = await row<{ id: string; inserted: boolean }>(tx, sql`insert into object_metadata
      (id, tenant_id, universal_id, api_name, label_singular, label_plural, description, icon, is_custom, is_system, storage, table_name, label_identifier_field)
      values (${uuidv7()}, ${t}, ${change.universalId}, ${apiName}, ${String(o.labelSingular)}, ${String(o.labelPlural)}, ${(o.description as string) ?? null}, ${(o.icon as string) ?? null}, true, false, 'generic', 'custom_record', ${labelField})
      on conflict (tenant_id, universal_id) do update set api_name = excluded.api_name, label_singular = excluded.label_singular, label_plural = excluded.label_plural,
        description = excluded.description, icon = excluded.icon, label_identifier_field = excluded.label_identifier_field, updated_at = now()
      returning id, (xmax = 0) as inserted`);
    if (res?.inserted) {
      // Same shape the metadata engine gives any custom object: system base fields, plus a name field unless the app names its own label field.
      let position = 0;
      for (const f of BASE_FIELDS) {
        await this.insertPlainField(tx, t, res.id, { apiName: f.apiName, label: f.label, type: f.type, isNullable: f.isNullable ?? true, isSystem: true }, uuidv5(`app-base:${change.universalId}:${f.apiName}`), ++position);
      }
      if (!o.labelIdentifierField) {
        await this.insertPlainField(tx, t, res.id, { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, isSystem: false, defaultValue: '' }, uuidv5(`app-name:${change.universalId}`), position + 1);
      }
    }
    void next;
    return res?.id;
  }

  private async insertPlainField(tx: Tx, tenantId: string, objectId: string, f: { apiName: string; label: string; type: string; isNullable: boolean; isSystem: boolean; defaultValue?: unknown }, universalId: string, position: number): Promise<void> {
    await tx.execute(sql`insert into field_metadata (id, tenant_id, object_id, universal_id, api_name, label, type, is_system, is_custom, is_nullable, default_value, position)
      values (${uuidv7()}, ${tenantId}, ${objectId}, ${universalId}, ${f.apiName}, ${f.label}, ${f.type}, ${f.isSystem}, ${!f.isSystem}, ${f.isNullable},
        ${f.defaultValue === undefined ? null : JSON.stringify(f.defaultValue)}::jsonb, ${position}) on conflict (object_id, api_name) do nothing`);
  }

  private async objectIdByRef(tx: Tx, tenantId: string, ref: string): Promise<string | undefined> {
    const r = await row<{ id: string }>(tx, sql`select id from object_metadata where tenant_id = ${tenantId} and (api_name = ${ref} or universal_id::text = ${ref}) limit 1`);
    return r?.id;
  }

  private async syncField(tx: Tx, scope: Scope, change: ManifestChange, f: Item | null, targetObject: string | null): Promise<string | undefined> {
    const t = scope.ctx.tenantId;
    if (change.op === 'delete') {
      await tx.execute(sql`delete from field_metadata where tenant_id = ${t} and universal_id = ${change.universalId} and is_custom`);
      return undefined;
    }
    if (!f) return undefined;
    const objRef = targetObject ?? String(f.__objectUniversalId);
    const objectId = await this.objectIdByRef(tx, t, objRef);
    if (!objectId) throw new AppsError('unknown_object', `Field "${String(f.apiName)}" targets unknown object "${objRef}"`, 422);
    const pos = 20 + Number(f.__position ?? 0);
    const type = String(f.type) as FieldType;
    const errors: string[] = [];
    if (f.options) { const r = optionsSchemaFor(type).safeParse(f.options); if (!r.success) errors.push(...r.error.issues.map((i) => `options.${i.path.join('.')}: ${i.message}`)); }
    const sRes = parseFieldSettings(type, (f.settings as Record<string, unknown> | undefined) ?? {});
    if (!sRes.success) errors.push(...sRes.error.issues.map((i) => `settings.${i.path.join('.')}: ${i.message}`));
    if (errors.length) throw new AppsError('invalid_field', `Field "${String(f.apiName)}" is invalid: ${errors.join('; ')}`, 422);
    const res = await row<{ id: string }>(tx, sql`insert into field_metadata
      (id, tenant_id, object_id, universal_id, api_name, label, description, icon, type, is_custom, is_system, is_nullable, is_unique, default_value, options, settings, relation, position)
      values (${uuidv7()}, ${t}, ${objectId}, ${change.universalId}, ${String(f.apiName)}, ${String(f.label)}, ${(f.description as string) ?? null}, ${(f.icon as string) ?? null}, ${String(f.type)}, true, false,
        ${f.isNullable !== false}, ${f.isUnique === true}, ${f.defaultValue === undefined ? null : JSON.stringify(f.defaultValue)}::jsonb, ${f.options ? JSON.stringify(f.options) : null}::jsonb,
        ${JSON.stringify(sRes.success ? sRes.data : {})}::jsonb, ${f.relation ? JSON.stringify(f.relation) : null}::jsonb, ${pos})
      on conflict (tenant_id, universal_id) do update set api_name = excluded.api_name, label = excluded.label, description = excluded.description, icon = excluded.icon,
        type = excluded.type, is_nullable = excluded.is_nullable, is_unique = excluded.is_unique, default_value = excluded.default_value, options = excluded.options,
        settings = excluded.settings, relation = excluded.relation, position = excluded.position, updated_at = now()
      returning id`);
    if ((sRes.success ? sRes.data : {}).indexed === true) {
      const obj = await row<{ table_name: string; storage: string; id: string }>(tx, sql`select table_name, storage, id from object_metadata where id = ${objectId}`);
      if (obj) await tx.execute(sql`select kasuwa_ensure_field_index(${obj.table_name}, ${String(f.apiName)}, ${obj.storage === 'generic' ? obj.id : null})`);
    }
    return res?.id;
  }

  // ---- role ----

  private async syncRole(tx: Tx, scope: Scope, change: ManifestChange, r: Item | null, next: AppManifest | null): Promise<string | undefined> {
    const t = scope.ctx.tenantId;
    if (change.op === 'delete') {
      await tx.execute(sql`delete from role where tenant_id = ${t} and universal_id = ${change.universalId}`);
      return undefined;
    }
    if (!r) return undefined;
    const known = new Set<string>(ALL_PERMISSION_FLAGS);
    const flags = (r.permissionFlags as string[] | undefined) ?? [];
    for (const f of flags) {
      if (!known.has(f)) throw new AppsError('unknown_flag', `Unknown permission flag ${f}`, 422);
      if (FORBIDDEN_APP_FLAGS.has(f)) throw new AppsError('forbidden_flag', `Apps cannot hold the ${f} permission`, 422);
    }
    const res = await row<{ id: string }>(tx, sql`insert into role
      (tenant_id, universal_id, label, description, is_editable, can_read_all, can_create_all, can_update_all, can_soft_delete_all, can_destroy_all)
      values (${t}, ${change.universalId}, ${String(r.label)}, ${(r.description as string) ?? null}, false, ${r.canReadAll === true}, ${r.canCreateAll === true}, ${r.canUpdateAll === true}, ${r.canSoftDeleteAll === true}, ${r.canDestroyAll === true})
      on conflict (tenant_id, universal_id) do update set label = excluded.label, description = excluded.description, can_read_all = excluded.can_read_all,
        can_create_all = excluded.can_create_all, can_update_all = excluded.can_update_all, can_soft_delete_all = excluded.can_soft_delete_all,
        can_destroy_all = excluded.can_destroy_all, updated_at = now()
      returning id`);
    const roleId = res!.id;
    await tx.execute(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${t}, ${roleId}, 'app', ${scope.installationId}) on conflict do nothing`);
    await tx.execute(sql`delete from role_permission_flag where role_id = ${roleId}`);
    for (const f of flags) await tx.execute(sql`insert into role_permission_flag (tenant_id, role_id, flag) values (${t}, ${roleId}, ${f})`);

    await tx.execute(sql`delete from object_permission where role_id = ${roleId}`);
    for (const p of (r.objectPermissions as Item[] | undefined) ?? []) {
      const objectId = await this.objectIdByRef(tx, t, String(p.object));
      if (!objectId) throw new AppsError('unknown_object', `Role references unknown object "${String(p.object)}"`, 422);
      await tx.execute(sql`insert into object_permission (tenant_id, role_id, object_id, can_read, can_create, can_update, can_soft_delete, can_destroy)
        values (${t}, ${roleId}, ${objectId}, ${p.canRead === true}, ${p.canCreate === true}, ${p.canUpdate === true}, ${p.canSoftDelete === true}, ${p.canDestroy === true})`);
    }
    await tx.execute(sql`delete from field_permission where role_id = ${roleId}`);
    for (const p of (r.fieldPermissions as Item[] | undefined) ?? []) {
      const field = await row<{ id: string }>(tx, sql`select f.id from field_metadata f join object_metadata o on o.id = f.object_id
        where f.tenant_id = ${t} and (o.api_name = ${String(p.object)} or o.universal_id::text = ${String(p.object)}) and (f.api_name = ${String(p.field)} or f.universal_id::text = ${String(p.field)})`);
      if (!field) throw new AppsError('unknown_field', `Role references unknown field "${String(p.object)}.${String(p.field)}"`, 422);
      await tx.execute(sql`insert into field_permission (tenant_id, role_id, field_id, can_read, can_update) values (${t}, ${roleId}, ${field.id}, ${p.canRead !== false}, ${p.canUpdate === true})`);
    }
    void next;
    await tx.execute(sql`update app_installation set role_id = ${roleId}, updated_at = now() where id = ${scope.installationId}`);
    return roleId;
  }

  /** Items recorded for an installation, for the UI and runtime. */
  async installedItems(tx: Tx, installationId: string, collection: string): Promise<{ universalId: string; refId: string | null; data: Item }[]> {
    const r = await rows<{ universal_id: string; ref_id: string | null; data: Item }>(tx, sql`select universal_id, ref_id, data from app_installed_item where installation_id = ${installationId} and collection = ${collection}`);
    return r.map((x) => ({ universalId: x.universal_id, refId: x.ref_id, data: x.data }));
  }
}
