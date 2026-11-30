import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ALL_PERMISSION_FLAGS, PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { badRequest, forbidden, notFound, unprocessable } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import type { FieldMeta } from '../../core/metadata/metadata.types';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { ViewService } from '../views/view.service';
import { WorkflowsService } from '../workflows/workflows.service';
import {
  applicable, CONFIG_FORMAT, ConfigManifestSchema, diffConfig, maskRecord, viewUniversalId, workflowUniversalId,
  type ConfigChange, type ConfigDiff, type ConfigManifest,
} from './config-manifest';

type ManifestField = ConfigManifest['objects'][number]['fields'][number];

const toManifestField = (f: FieldMeta): ManifestField => ({
  universalId: f.universalId, apiName: f.apiName, label: f.label, ...(f.description ? { description: f.description } : {}), ...(f.icon ? { icon: f.icon } : {}),
  type: f.type, isNullable: f.isNullable, isUnique: f.isUnique, ...(f.defaultValue !== null && f.defaultValue !== undefined ? { defaultValue: f.defaultValue } : {}),
  ...(f.options?.length ? { options: f.options.map((o) => ({ value: o.value, label: o.label, ...(o.color ? { color: o.color } : {}) })) } : {}),
  ...(f.settings && Object.keys(f.settings).length ? { settings: f.settings } : {}),
  ...(f.relation && (f.relation as { targetObject?: string }).targetObject ? { relation: { targetObject: (f.relation as { targetObject: string }).targetObject, kind: 'MANY_TO_ONE' as const } } : {}),
});

export type ExportOptions = { sampleObjects?: string[]; sampleLimit?: number };
export type SandboxRow = { id: string; name: string; status: 'DRAFT' | 'DEPLOYED'; maskedSample: boolean; createdAt: string; deployedAt: string | null; diff: ConfigDiff | null };

@Injectable()
export class SandboxesService {
  constructor(
    private readonly dbs: DbService,
    private readonly metadata: MetadataService,
    private readonly records: RecordsService,
    private readonly views: ViewService,
    private readonly workflows: WorkflowsService,
  ) {}

  private assertManage(ctx: RequestContext): void {
    if (!ctx.permissionFlags.has(PermissionFlag.SANDBOX_MANAGE)) throw forbidden('Missing permission SANDBOX_MANAGE');
  }

  /* ---------------- export ---------------- */

  async exportConfig(ctx: RequestContext, opts: ExportOptions = {}, checked = false): Promise<ConfigManifest> {
    if (!checked) this.assertManage(ctx);
    const idx = await this.metadata.index(ctx.tenantId);
    const objects = idx.objects.filter((o) => o.isCustom && !o.isSystem).map((o) => ({
      universalId: o.universalId, apiName: o.apiName, labelSingular: o.labelSingular, labelPlural: o.labelPlural, ...(o.description ? { description: o.description } : {}),
      ...(o.icon ? { icon: o.icon } : {}), ...(o.labelIdentifierField ? { labelIdentifierField: o.labelIdentifierField } : {}),
      fields: o.fields.filter((f) => f.isCustom && f.apiName !== 'name').map(toManifestField),
    }));
    const fieldExtensions = idx.objects.filter((o) => !(o.isCustom && !o.isSystem)).flatMap((o) =>
      o.fields.filter((f) => f.isCustom).map((f) => ({ universalId: f.universalId, targetObject: o.apiName, field: toManifestField(f) })));

    const data = await this.dbs.withTenantTx(ctx, async (tx) => {
      const views = await rows<{ id: string; name: string; object: string; type: string; icon: string | null; filter: Record<string, unknown>; sorts: unknown; group_by: unknown; settings: Record<string, unknown> }>(tx, sql`
        select v.id, v.name, o.api_name as object, v.type, v.icon, v.filter, v.sorts, v.group_by, v.settings
        from "view" v join object_metadata o on o.id = v.object_id where v.visibility = 'SHARED' order by o.api_name, v.position, v.name`);
      const vf = await rows<{ view_id: string; api_name: string; width: number | null; is_visible: boolean }>(tx, sql`
        select vf.view_id, f.api_name, vf.width, vf.is_visible from view_field vf join field_metadata f on f.id = vf.field_id order by vf.position`);
      const wf = await rows<{ name: string; description: string | null; trigger: unknown; steps: unknown }>(tx, sql`
        select w.name, w.description, v.trigger, v.steps from workflow w join workflow_version v on v.id = w.active_version_id where w.deleted_at is null order by w.name`);
      const roles = await rows<{ id: string; universal_id: string; label: string; description: string | null; can_read_all: boolean; can_create_all: boolean; can_update_all: boolean; can_soft_delete_all: boolean; can_destroy_all: boolean; can_update_settings: boolean; access_all_programmes: boolean }>(tx, sql`
        select id, universal_id, label, description, can_read_all, can_create_all, can_update_all, can_soft_delete_all, can_destroy_all, can_update_settings, access_all_programmes from role where is_editable order by label`);
      const flags = await rows<{ role_id: string; flag: string }>(tx, sql`select role_id, flag from role_permission_flag`);
      const ops = await rows<{ role_id: string; object: string; can_read: boolean | null; can_create: boolean | null; can_update: boolean | null; can_soft_delete: boolean | null; can_destroy: boolean | null }>(tx, sql`
        select p.role_id, o.api_name as object, p.can_read, p.can_create, p.can_update, p.can_soft_delete, p.can_destroy from object_permission p join object_metadata o on o.id = p.object_id`);
      return { views, vf, wf, roles, flags, ops };
    });

    const manifest: ConfigManifest = {
      format: CONFIG_FORMAT, version: 1, exportedAt: new Date().toISOString(), objects, fieldExtensions,
      views: data.views.map((v) => ({
        universalId: viewUniversalId(v.object, v.name), name: v.name, object: v.object, type: v.type as ConfigManifest['views'][number]['type'], icon: v.icon,
        fields: data.vf.filter((x) => x.view_id === v.id).map((x) => ({ field: x.api_name, width: x.width, visible: x.is_visible })),
        filter: v.filter ?? {}, sorts: (v.sorts as never) ?? [], groupBy: (v.group_by as never) ?? [], settings: v.settings ?? {},
      })),
      workflows: data.wf.map((w) => ({ universalId: workflowUniversalId(w.name), name: w.name, description: w.description, definition: { trigger: w.trigger, steps: w.steps }, active: true })),
      roles: data.roles.map((r) => ({
        universalId: r.universal_id, label: r.label, description: r.description, canReadAll: r.can_read_all, canCreateAll: r.can_create_all, canUpdateAll: r.can_update_all,
        canSoftDeleteAll: r.can_soft_delete_all, canDestroyAll: r.can_destroy_all, canUpdateSettings: r.can_update_settings, accessAllProgrammes: r.access_all_programmes,
        flags: data.flags.filter((f) => f.role_id === r.id).map((f) => f.flag).sort(),
        objectPermissions: data.ops.filter((p) => p.role_id === r.id).map((p) => ({ object: p.object, canRead: p.can_read, canCreate: p.can_create, canUpdate: p.can_update, canSoftDelete: p.can_soft_delete, canDestroy: p.can_destroy })),
      })),
    };

    if (opts.sampleObjects?.length) {
      const sample: Record<string, Record<string, unknown>[]> = {};
      const limit = Math.min(opts.sampleLimit ?? 25, 100);
      for (const name of opts.sampleObjects) {
        const meta = idx.object(name);
        if (!meta) throw badRequest(`Unknown object "${name}" in sampleObjects`);
        const list = await this.dbs.withTenantTx(ctx, (tx) => this.records.list(tx, ctx, name, { limit }));
        sample[name] = list.data.map((r, i) => maskRecord(r, meta.fields.filter((f) => !f.isSystem || f.apiName === 'name'), i + 1));
      }
      manifest.sample = sample;
    }
    return manifest;
  }

  /* ---------------- sandboxes ---------------- */

  private dto(r: { id: string; name: string; status: 'DRAFT' | 'DEPLOYED'; masked_sample: boolean; created_at: string; deployed_at: string | null; diff: ConfigDiff | null }): SandboxRow {
    return { id: r.id, name: r.name, status: r.status, maskedSample: r.masked_sample, createdAt: toIso(r.created_at), deployedAt: r.deployed_at && toIso(r.deployed_at), diff: r.diff };
  }

  /** Stores an imported manifest as a sandbox and returns the preview of what deploying it would change here. */
  async create(ctx: RequestContext, input: { name: string; manifest: unknown }) {
    this.assertManage(ctx);
    const parsed = ConfigManifestSchema.safeParse(input.manifest);
    if (!parsed.success) throw unprocessable('Not a valid configuration manifest', parsed.error.issues.slice(0, 20).map((i) => ({ field: i.path.join('.'), message: i.message })));
    const manifest = parsed.data;
    const diff = diffConfig(manifest, await this.exportConfig(ctx, {}, true));
    const masked = !!manifest.sample && Object.keys(manifest.sample).length > 0;
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<{ id: string; name: string; status: 'DRAFT'; masked_sample: boolean; created_at: string; deployed_at: null; diff: ConfigDiff }>(tx, sql`
      insert into config_sandbox (tenant_id, name, manifest, masked_sample, diff, created_by)
      values (${ctx.tenantId}, ${input.name}, ${JSON.stringify(manifest)}::jsonb, ${masked}, ${JSON.stringify(diff)}::jsonb, ${ctx.memberId}) returning id, name, status, masked_sample, created_at, deployed_at, diff`));
    return this.dto(r!);
  }

  async list(ctx: RequestContext): Promise<SandboxRow[]> {
    this.assertManage(ctx);
    const r = await this.dbs.withTenantTx(ctx, (tx) => rows<{ id: string; name: string; status: 'DRAFT' | 'DEPLOYED'; masked_sample: boolean; created_at: string; deployed_at: string | null; diff: ConfigDiff | null }>(tx,
      sql`select id, name, status, masked_sample, created_at, deployed_at, diff from config_sandbox order by created_at desc`));
    return r.map((x) => this.dto(x));
  }

  private async load(ctx: RequestContext, id: string) {
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<{ id: string; name: string; status: 'DRAFT' | 'DEPLOYED'; masked_sample: boolean; created_at: string; deployed_at: string | null; diff: ConfigDiff | null; manifest: ConfigManifest }>(tx,
      sql`select id, name, status, masked_sample, created_at, deployed_at, diff, manifest from config_sandbox where id = ${id}`));
    if (!r) throw notFound('Sandbox not found');
    return r;
  }

  async get(ctx: RequestContext, id: string) {
    this.assertManage(ctx);
    const r = await this.load(ctx, id);
    return { ...this.dto(r), manifest: r.manifest };
  }

  /** Re-diffs against the tenant as it is now (configuration may have changed since the sandbox was created). */
  async preview(ctx: RequestContext, id: string) {
    this.assertManage(ctx);
    const r = await this.load(ctx, id);
    const diff = diffConfig(r.manifest, await this.exportConfig(ctx, {}, true));
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update config_sandbox set diff = ${JSON.stringify(diff)}::jsonb where id = ${id}`));
    return { id, diff, willApply: applicable(diff) };
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    this.assertManage(ctx);
    await this.load(ctx, id);
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`delete from config_sandbox where id = ${id}`));
  }

  /* ---------------- deploy ---------------- */

  async deploy(ctx: RequestContext, id: string, opts: { includeSample?: boolean } = {}) {
    this.assertManage(ctx);
    const sb = await this.load(ctx, id);
    const m = sb.manifest;
    const diff = diffConfig(m, await this.exportConfig(ctx, {}, true));
    const todo = applicable(diff);
    const has = (col: ConfigChange['collection'], key: string) => todo.some((c) => c.collection === col && c.key === key);
    const applied: string[] = [];
    const skipped: string[] = diff.changes.filter((c) => !todo.includes(c)).map((c) => `${c.collection}:${c.key} (${c.op}${c.note ? `, ${c.note}` : ''})`);

    // 1. custom objects, then their fields
    for (const o of m.objects) {
      let idx = await this.metadata.index(ctx.tenantId);
      let obj = idx.object(o.apiName);
      if (!obj && has('objects', o.apiName)) {
        obj = await this.metadata.createObject(ctx, { apiName: o.apiName, labelSingular: o.labelSingular, labelPlural: o.labelPlural, description: o.description, icon: o.icon });
        await this.stampObject(ctx, obj.id, o.universalId);
        applied.push(`objects:${o.apiName}:create`);
      } else if (obj && has('objects', o.apiName)) {
        await this.metadata.updateObject(ctx, obj.id, { labelSingular: o.labelSingular, labelPlural: o.labelPlural, description: o.description ?? null, icon: o.icon ?? null });
        applied.push(`objects:${o.apiName}:update`);
      }
      if (!obj) continue;
      for (const f of o.fields) await this.applyField(ctx, obj.id, obj.apiName, f, has('objects.fields', `${o.apiName}.${f.apiName}`), applied);
      idx = await this.metadata.index(ctx.tenantId);
      if (o.labelIdentifierField && idx.field(o.apiName, o.labelIdentifierField) && idx.object(o.apiName)!.labelIdentifierField !== o.labelIdentifierField) {
        await this.metadata.updateObject(ctx, obj.id, { labelIdentifierField: o.labelIdentifierField });
      }
    }
    // 2. custom fields on standard (or other) objects
    for (const e of m.fieldExtensions) {
      const obj = (await this.metadata.index(ctx.tenantId)).object(e.targetObject);
      if (!obj) { skipped.push(`fieldExtensions:${e.targetObject}.${e.field.apiName} (object missing here)`); continue; }
      await this.applyField(ctx, obj.id, obj.apiName, e.field, has('fieldExtensions', `${e.targetObject}.${e.field.apiName}`), applied);
    }
    // 3. views, workflows, roles
    for (const v of m.views) if (has('views', `${v.object}/${v.name}`)) await this.applyView(ctx, v, applied, skipped);
    for (const w of m.workflows) if (has('workflows', w.name)) await this.applyWorkflow(ctx, w, applied, skipped);
    for (const r of m.roles) if (has('roles', r.label)) await this.applyRole(ctx, r, applied, skipped);

    // 4. masked sample records (only when asked, and only into empty objects so a re-deploy never duplicates them)
    let samples = 0;
    if (opts.includeSample && m.sample) {
      for (const [object, recs] of Object.entries(m.sample)) {
        const have = await this.dbs.withTenantTx(ctx, (tx) => this.records.list(tx, ctx, object, { limit: 1 })).catch(() => null);
        if (!have) { skipped.push(`sample:${object} (object missing here)`); continue; }
        if (have.totalCount > 0) { skipped.push(`sample:${object} (already has records)`); continue; }
        for (const r of recs) {
          try {
            await this.dbs.withTenantTx(ctx, (tx) => this.records.create(tx, ctx, object, r));
            samples += 1;
          } catch {
            skipped.push(`sample:${object} (a record did not validate)`);
          }
        }
      }
    }
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update config_sandbox set status = 'DEPLOYED', deployed_at = now(), diff = ${JSON.stringify(diff)}::jsonb where id = ${id}`));
    return { applied, skipped, sampleRecords: samples };
  }

  private async stampObject(ctx: RequestContext, objectId: string, universalId: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update object_metadata set universal_id = ${universalId} where id = ${objectId}`));
    await this.metadata.invalidate(ctx.tenantId);
  }

  private async applyField(ctx: RequestContext, objectId: string, objectName: string, f: ManifestField, changed: boolean, applied: string[]): Promise<void> {
    if (!changed) return;
    const idx = await this.metadata.index(ctx.tenantId);
    const cur = idx.field(objectName, f.apiName);
    if (!cur) {
      const created = await this.metadata.createField(ctx, objectId, {
        apiName: f.apiName, label: f.label, type: f.type, description: f.description, icon: f.icon, isNullable: f.isNullable, isUnique: f.isUnique,
        defaultValue: f.defaultValue, options: f.options?.map((o, i) => ({ ...o, position: i })), settings: f.settings, relation: f.relation,
      });
      await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update field_metadata set universal_id = ${f.universalId} where id = ${created.id}`));
      await this.metadata.invalidate(ctx.tenantId);
      applied.push(`field:${objectName}.${f.apiName}:create`);
    } else if (cur.type === f.type) {
      await this.metadata.updateField(ctx, cur.id, {
        label: f.label, description: f.description ?? null, icon: f.icon ?? null, isNullable: f.isNullable, isUnique: f.isUnique,
        ...(f.options ? { options: f.options.map((o, i) => ({ ...o, position: i })) } : {}), ...(f.settings ? { settings: f.settings } : {}),
      });
      applied.push(`field:${objectName}.${f.apiName}:update`);
    }
  }

  private async applyView(ctx: RequestContext, v: ConfigManifest['views'][number], applied: string[], skipped: string[]): Promise<void> {
    const idx = await this.metadata.index(ctx.tenantId);
    const obj = idx.object(v.object);
    if (!obj) { skipped.push(`views:${v.object}/${v.name} (object missing here)`); return; }
    const fields = v.fields.flatMap((f, i) => {
      const meta = obj.fields.find((x) => x.apiName === f.field);
      return meta ? [{ fieldId: meta.id, position: i, width: f.width ?? null, isVisible: f.visible }] : [];
    });
    const input = { objectId: obj.id, name: v.name, type: v.type, icon: v.icon ?? null, visibility: 'SHARED' as const, filter: v.filter, sorts: v.sorts, groupBy: v.groupBy as never, settings: v.settings, fields };
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const existing = await row<{ id: string }>(tx, sql`select id from "view" where object_id = ${obj.id} and name = ${v.name} and visibility = 'SHARED'`);
      if (existing) await this.views.replaceInTx(tx, ctx, existing.id, input as never);
      else await this.views.createInTx(tx, ctx, input as never);
    });
    applied.push(`views:${v.object}/${v.name}`);
  }

  private async applyWorkflow(ctx: RequestContext, w: ConfigManifest['workflows'][number], applied: string[], skipped: string[]): Promise<void> {
    try {
      const def = this.workflows.validate(w.definition);
      const existing = (await this.workflows.list(ctx) as { id: string; name: string }[]).find((x) => x.name === w.name);
      let wfId: string;
      let versionId: string;
      if (!existing) {
        const created = await this.workflows.create(ctx, w.name, def);
        wfId = created.id;
        versionId = (await this.workflows.detail(ctx, wfId)).versions[0]!.id;
      } else {
        wfId = existing.id;
        const d = await this.workflows.detail(ctx, wfId);
        const draft = d.versions.find((v) => v.status === 'DRAFT') ?? (await this.workflows.newDraft(ctx, wfId, d.versions[0]!.id));
        versionId = draft.id;
        await this.workflows.saveDraft(ctx, wfId, versionId, def);
      }
      if (w.active) await this.workflows.publish(ctx, wfId, versionId);
      applied.push(`workflows:${w.name}`);
    } catch (e) {
      // typically an action or trigger type this tenant does not have; the draft is kept, nothing is half-published
      skipped.push(`workflows:${w.name} (${e instanceof Error ? e.message : 'failed'})`);
    }
  }

  private async applyRole(ctx: RequestContext, r: ConfigManifest['roles'][number], applied: string[], skipped: string[]): Promise<void> {
    const known = new Set<string>(ALL_PERMISSION_FLAGS);
    await this.dbs.withTenantTx(ctx, async (tx: Tx) => {
      let cur = await row<{ id: string; is_editable: boolean }>(tx, sql`select id, is_editable from role where label = ${r.label}`);
      if (cur && !cur.is_editable) { skipped.push(`roles:${r.label} (built-in role)`); return; }
      if (!cur) {
        cur = await row<{ id: string; is_editable: boolean }>(tx, sql`insert into role (tenant_id, universal_id, label, description, can_read_all, can_create_all, can_update_all, can_soft_delete_all, can_destroy_all, can_update_settings, access_all_programmes)
          values (${ctx.tenantId}, ${r.universalId ?? randomUUID()}, ${r.label}, ${r.description ?? null}, ${r.canReadAll}, ${r.canCreateAll}, ${r.canUpdateAll}, ${r.canSoftDeleteAll}, ${r.canDestroyAll}, ${r.canUpdateSettings}, ${r.accessAllProgrammes}) returning id, is_editable`);
      } else {
        await tx.execute(sql`update role set description = ${r.description ?? null}, can_read_all = ${r.canReadAll}, can_create_all = ${r.canCreateAll}, can_update_all = ${r.canUpdateAll}, can_soft_delete_all = ${r.canSoftDeleteAll},
          can_destroy_all = ${r.canDestroyAll}, can_update_settings = ${r.canUpdateSettings}, access_all_programmes = ${r.accessAllProgrammes}, updated_at = now() where id = ${cur.id}`);
      }
      await tx.execute(sql`delete from role_permission_flag where role_id = ${cur!.id}`);
      for (const flag of r.flags.filter((f) => known.has(f))) await tx.execute(sql`insert into role_permission_flag (tenant_id, role_id, flag) values (${ctx.tenantId}, ${cur!.id}, ${flag}) on conflict do nothing`);
      await tx.execute(sql`delete from object_permission where role_id = ${cur!.id}`);
      for (const p of r.objectPermissions) {
        const o = await row<{ id: string }>(tx, sql`select id from object_metadata where api_name = ${p.object}`);
        if (!o) continue;
        await tx.execute(sql`insert into object_permission (tenant_id, role_id, object_id, can_read, can_create, can_update, can_soft_delete, can_destroy)
          values (${ctx.tenantId}, ${cur!.id}, ${o.id}, ${p.canRead}, ${p.canCreate}, ${p.canUpdate}, ${p.canSoftDelete}, ${p.canDestroy})`);
      }
    });
    applied.push(`roles:${r.label}`);
  }
}
