import { gunzipSync, gzipSync } from 'node:zlib';
import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  fieldValueSchema, FieldTypeSchema, optionsSchemaFor, parseFieldSettings, relationSchemaFor, uuidv5, uuidv7,
  type FieldType,
} from '@kasuwa/shared';
import { DbService, row, rows, Tx } from '../db/db.service';
import { RedisService } from '../redis/redis.module';
import { badRequest, conflict, forbidden, notFound, zodErrors } from '../http/problem';
import { RequestContext, systemContext } from '../request-context/request-context';
import { FieldMeta, jsonColumnOf, MetadataIndex, MetadataSnapshot, ObjectMeta } from './metadata.types';
import { BASE_FIELDS, standardObjects, StdFieldDef, StdObjectDef } from './standard-objects';

type ObjectRow = {
  id: string; universal_id: string; api_name: string; label_singular: string; label_plural: string; description: string | null;
  icon: string | null; is_system: boolean; is_custom: boolean; is_active: boolean; programme_scoped: boolean;
  storage: 'table' | 'generic'; table_name: string; label_identifier_field: string | null; duplicate_criteria: unknown;
};
type FieldRow = {
  id: string; object_id: string; universal_id: string; api_name: string; label: string; description: string | null; icon: string | null;
  type: FieldType; is_system: boolean; is_custom: boolean; is_nullable: boolean; is_unique: boolean; default_value: unknown;
  options: FieldMeta['options']; settings: Record<string, unknown> | null; relation: FieldMeta['relation']; is_active: boolean; position: number;
};

export const API_NAME = /^[a-z][a-zA-Z0-9]{0,62}$/;
const RESERVED_OBJECT_NAMES = new Set(['metadata', 'batch', 'query', 'aggregate', 'records', 'tenantMember', 'programme']);

const CreateObjectSchema = z.object({
  apiName: z.string().regex(API_NAME, 'Use camelCase letters and digits, starting with a letter'),
  labelSingular: z.string().min(1).max(100),
  labelPlural: z.string().min(1).max(100),
  description: z.string().max(1000).nullish(),
  icon: z.string().max(64).nullish(),
  programmeScoped: z.boolean().default(true),
});
const UpdateObjectSchema = z.object({
  labelSingular: z.string().min(1).max(100),
  labelPlural: z.string().min(1).max(100),
  description: z.string().max(1000).nullable(),
  icon: z.string().max(64).nullable(),
  isActive: z.boolean(),
  labelIdentifierField: z.string().nullable(),
  duplicateCriteria: z.array(z.array(z.string())),
}).partial().strict();

const CreateFieldSchema = z.object({
  apiName: z.string().regex(API_NAME, 'Use camelCase letters and digits, starting with a letter'),
  label: z.string().min(1).max(100),
  type: FieldTypeSchema,
  description: z.string().max(1000).nullish(),
  icon: z.string().max(64).nullish(),
  isNullable: z.boolean().default(true),
  isUnique: z.boolean().default(false),
  defaultValue: z.unknown().optional(),
  options: z.unknown().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  relation: z.unknown().optional(),
});
const UpdateFieldSchema = z.object({
  label: z.string().min(1).max(100),
  description: z.string().max(1000).nullable(),
  icon: z.string().max(64).nullable(),
  isActive: z.boolean(),
  isNullable: z.boolean(),
  isUnique: z.boolean(),
  defaultValue: z.unknown(),
  options: z.unknown(),
  settings: z.record(z.string(), z.unknown()),
  position: z.number().int(),
}).partial().strict();

export type CreateObjectInput = z.input<typeof CreateObjectSchema>;
export type CreateFieldInput = z.input<typeof CreateFieldSchema>;

const mapField = (r: FieldRow): FieldMeta => ({
  id: r.id, universalId: r.universal_id, apiName: r.api_name, label: r.label, description: r.description, icon: r.icon, type: r.type,
  isSystem: r.is_system, isCustom: r.is_custom, isNullable: r.is_nullable, isUnique: r.is_unique, defaultValue: r.default_value ?? null,
  options: r.options ?? null, settings: r.settings ?? {}, relation: r.relation ?? null, isActive: r.is_active, position: r.position,
});

@Injectable()
export class MetadataService {
  private readonly log = new Logger(MetadataService.name);
  private readonly local = new Map<string, MetadataIndex>();

  constructor(
    private readonly dbs: DbService,
    private readonly redis: RedisService,
  ) {}

  // ---- cache ----------------------------------------------------------------

  private versionKey = (tenantId: string) => `kasuwa:meta:v:${tenantId}`;
  private snapKey = (tenantId: string, v: number) => `kasuwa:meta:z:${tenantId}:${v}`;

  /**
   * Tenant metadata, cached in Redis (versioned) and in process memory. Pass `tx` when you are already inside
   * `withTenantTx` so a cache miss does not need a second connection.
   */
  async index(tenantId: string, tx?: Tx): Promise<MetadataIndex> {
    let version: number;
    try {
      version = Number((await this.redis.client.get(this.versionKey(tenantId))) ?? 0);
      const hit = this.local.get(tenantId);
      if (hit && hit.version === version) return hit;
      const cached = await this.redis.client.getBuffer(this.snapKey(tenantId, version));
      if (cached) {
        const idx = new MetadataIndex(JSON.parse(gunzipSync(cached).toString('utf8')) as MetadataSnapshot);
        this.local.set(tenantId, idx);
        return idx;
      }
    } catch (e) {
      this.log.warn(`metadata cache unavailable: ${(e as Error).message}`);
      this.local.delete(tenantId);
      return new MetadataIndex(await this.loadSnapshot(tenantId, 0, tx));
    }
    const snap = await this.loadSnapshot(tenantId, version, tx);
    try {
      // gzip: a snapshot is ~0.5 MB of repetitive JSON; uncompressed, a few hundred workspaces fill Redis.
      await this.redis.client.set(this.snapKey(tenantId, version), gzipSync(JSON.stringify(snap)), 'EX', 3600);
    } catch {
      /* cache is best-effort */
    }
    const idx = new MetadataIndex(snap);
    this.local.set(tenantId, idx);
    return idx;
  }

  /** Bumps the tenant's metadata version; every process picks up the change on its next read. */
  async invalidate(tenantId: string): Promise<void> {
    this.local.delete(tenantId);
    try {
      await this.redis.client.incr(this.versionKey(tenantId));
    } catch (e) {
      this.log.warn(`metadata invalidate failed: ${(e as Error).message}`);
    }
  }

  private async loadSnapshot(tenantId: string, version: number, tx?: Tx): Promise<MetadataSnapshot> {
    const run = async (t: Tx): Promise<MetadataSnapshot> => {
      const objs = await rows<ObjectRow>(t, sql`select * from object_metadata order by is_custom, api_name`);
      const flds = await rows<FieldRow>(t, sql`select * from field_metadata order by position, created_at, api_name`);
      const byObject = new Map<string, FieldMeta[]>();
      for (const f of flds) {
        const list = byObject.get(f.object_id) ?? [];
        list.push(mapField(f));
        byObject.set(f.object_id, list);
      }
      const objects: ObjectMeta[] = objs.map((o) => ({
        id: o.id, universalId: o.universal_id, apiName: o.api_name, labelSingular: o.label_singular, labelPlural: o.label_plural,
        description: o.description, icon: o.icon, isSystem: o.is_system, isCustom: o.is_custom, isActive: o.is_active,
        programmeScoped: o.programme_scoped, storage: o.storage, tableName: o.table_name,
        labelIdentifierField: o.label_identifier_field, duplicateCriteria: o.duplicate_criteria, fields: byObject.get(o.id) ?? [],
      }));
      return { tenantId, version, objects };
    };
    return tx ? run(tx) : this.dbs.withTenantTx(systemContext(tenantId), run);
  }

  // ---- standard objects -----------------------------------------------------

  /**
   * Upserts all registered standard objects and their fields for a tenant (by universal id). Idempotent; safe to
   * call on every deploy for existing tenants. Never touches custom metadata.
   */
  async syncStandardObjects(tx: Tx, tenantId: string): Promise<void> {
    for (const def of standardObjects()) await this.upsertStandardObject(tx, tenantId, def);
    await this.invalidate(tenantId);
  }

  private async upsertStandardObject(tx: Tx, tenantId: string, def: StdObjectDef): Promise<void> {
    const uid = uuidv5(`object:${def.apiName}`);
    const programmeScoped = def.programmeScoped ?? true;
    const obj = await row<{ id: string }>(
      tx,
      sql`insert into object_metadata (id, tenant_id, universal_id, api_name, label_singular, label_plural, description, icon, is_system,
            is_custom, programme_scoped, storage, table_name, label_identifier_field)
          values (${uuidv7()}, ${tenantId}, ${uid}, ${def.apiName}, ${def.labelSingular}, ${def.labelPlural}, ${def.description ?? null},
            ${def.icon}, true, false, ${programmeScoped}, 'table', ${def.tableName}, ${def.labelIdentifierField})
          on conflict (tenant_id, universal_id) do update set table_name = excluded.table_name, is_system = true
          returning id`,
    );
    const objectId = obj!.id;
    const all: StdFieldDef[] = [...BASE_FIELDS, ...def.fields];
    let position = 0;
    for (const f of all) {
      position += 1;
      await this.insertField(tx, tenantId, objectId, f, { universalId: uuidv5(`field:${def.apiName}.${f.apiName}`), isCustom: false, position, onConflictSkip: true });
    }
  }

  private async insertField(
    tx: Tx, tenantId: string, objectId: string, f: StdFieldDef,
    o: { universalId: string; isCustom: boolean; position: number; onConflictSkip?: boolean },
  ): Promise<string> {
    const settings = { ...(f.settings ?? {}), ...(f.column ? { column: f.column } : {}) };
    const id = uuidv7();
    const res = await row<{ id: string }>(
      tx,
      sql`insert into field_metadata (id, tenant_id, object_id, universal_id, api_name, label, description, icon, type, is_system, is_custom,
            is_nullable, is_unique, default_value, options, settings, relation, position)
          values (${id}, ${tenantId}, ${objectId}, ${o.universalId}, ${f.apiName}, ${f.label}, ${f.description ?? null}, ${f.icon ?? null}, ${f.type},
            ${f.isSystem ?? false}, ${o.isCustom}, ${f.isNullable ?? true}, ${f.isUnique ?? false},
            ${f.defaultValue === undefined ? null : JSON.stringify(f.defaultValue)}::jsonb,
            ${f.options ? JSON.stringify(f.options) : null}::jsonb, ${JSON.stringify(settings)}::jsonb,
            ${f.relation ? JSON.stringify(f.relation) : null}::jsonb, ${o.position})
          ${o.onConflictSkip ? sql`on conflict (object_id, api_name) do nothing` : sql``}
          returning id`,
    );
    return res?.id ?? id;
  }

  // ---- objects --------------------------------------------------------------

  async listObjects(ctx: RequestContext, opts: { includeInactive?: boolean } = {}): Promise<ObjectMeta[]> {
    const idx = await this.index(ctx.tenantId);
    return idx.objects.filter((o) => opts.includeInactive || o.isActive);
  }

  /**
   * Live record count per object id, for the data model list. One savepoint per object, so a table that cannot be
   * counted (a feature table not migrated here) is reported as null instead of failing the whole list.
   */
  async objectStats(ctx: RequestContext): Promise<Record<string, number | null>> {
    const objects = (await this.index(ctx.tenantId)).objects.filter((o) => o.isActive);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const out: Record<string, number | null> = {};
      for (const o of objects) {
        const where = o.storage === 'generic' ? sql`where object_id = ${o.id}::uuid and deleted_at is null` : sql`where deleted_at is null`;
        try {
          out[o.id] = await tx.transaction(async (sp) => (await row<{ n: number }>(sp, sql`select count(*)::int as n from ${sql.identifier(o.tableName)} ${where}`))?.n ?? 0);
        } catch {
          out[o.id] = null;
        }
      }
      return out;
    });
  }

  async getObject(ctx: RequestContext, id: string): Promise<ObjectMeta> {
    const o = (await this.index(ctx.tenantId)).objectById(id);
    if (!o) throw notFound('Object not found');
    return o;
  }

  async createObject(ctx: RequestContext, raw: unknown): Promise<ObjectMeta> {
    const parsed = CreateObjectSchema.safeParse(raw);
    if (!parsed.success) throw badRequest('Invalid object', zodErrors(parsed.error));
    const input = parsed.data;
    if (RESERVED_OBJECT_NAMES.has(input.apiName)) throw badRequest(`"${input.apiName}" is reserved`, [{ field: 'apiName', message: 'Reserved name' }]);
    const id = uuidv7();
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const exists = await row(tx, sql`select 1 from object_metadata where api_name = ${input.apiName}`);
      if (exists) throw conflict(`An object named "${input.apiName}" already exists`, [{ field: 'apiName', message: 'Already in use' }]);
      await tx.execute(sql`insert into object_metadata (id, tenant_id, universal_id, api_name, label_singular, label_plural, description, icon,
          is_system, is_custom, programme_scoped, storage, table_name, label_identifier_field)
        values (${id}, ${ctx.tenantId}, ${uuidv7()}, ${input.apiName}, ${input.labelSingular}, ${input.labelPlural}, ${input.description ?? null},
          ${input.icon ?? null}, false, true, ${input.programmeScoped}, 'generic', 'custom_record', 'name')`);
      let position = 0;
      for (const f of BASE_FIELDS) {
        position += 1;
        await this.insertField(tx, ctx.tenantId, id, f, { universalId: uuidv7(), isCustom: false, position });
      }
      await this.insertField(tx, ctx.tenantId, id, { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' }, {
        universalId: uuidv7(), isCustom: true, position: position + 1,
      });
    });
    await this.invalidate(ctx.tenantId);
    return this.getObject(ctx, id);
  }

  async updateObject(ctx: RequestContext, id: string, raw: unknown): Promise<ObjectMeta> {
    const parsed = UpdateObjectSchema.safeParse(raw);
    if (!parsed.success) throw badRequest('Invalid object', zodErrors(parsed.error));
    const p = parsed.data;
    const current = await this.getObject(ctx, id);
    if (current.isSystem && p.isActive === false) throw forbidden('System objects cannot be deactivated');
    if (p.labelIdentifierField && !current.fields.some((f) => f.apiName === p.labelIdentifierField)) {
      throw badRequest('Unknown label identifier field', [{ field: 'labelIdentifierField', message: 'No such field' }]);
    }
    await this.dbs.withTenantTx(ctx, (tx) =>
      tx.execute(sql`update object_metadata set
        label_singular = coalesce(${p.labelSingular ?? null}, label_singular),
        label_plural = coalesce(${p.labelPlural ?? null}, label_plural),
        description = case when ${'description' in p} then ${p.description ?? null} else description end,
        icon = case when ${'icon' in p} then ${p.icon ?? null} else icon end,
        is_active = coalesce(${p.isActive ?? null}, is_active),
        label_identifier_field = case when ${'labelIdentifierField' in p} then ${p.labelIdentifierField ?? null} else label_identifier_field end,
        duplicate_criteria = case when ${'duplicateCriteria' in p} then ${JSON.stringify(p.duplicateCriteria ?? [])}::jsonb else duplicate_criteria end,
        updated_at = now()
        where id = ${id}`),
    );
    await this.invalidate(ctx.tenantId);
    return this.getObject(ctx, id);
  }

  async deleteObject(ctx: RequestContext, id: string): Promise<void> {
    const o = await this.getObject(ctx, id);
    if (!o.isCustom) throw forbidden('Standard objects cannot be deleted');
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`delete from object_metadata where id = ${id}`));
    await this.invalidate(ctx.tenantId);
  }

  // ---- fields ---------------------------------------------------------------

  async listFields(ctx: RequestContext, objectId: string): Promise<FieldMeta[]> {
    return (await this.getObject(ctx, objectId)).fields;
  }

  async createField(ctx: RequestContext, objectId: string, raw: unknown): Promise<FieldMeta> {
    const parsed = CreateFieldSchema.safeParse(raw);
    if (!parsed.success) throw badRequest('Invalid field', zodErrors(parsed.error));
    const input = parsed.data;
    const idx = await this.index(ctx.tenantId);
    const obj = idx.objectById(objectId);
    if (!obj) throw notFound('Object not found');
    if (!obj.isActive) throw badRequest('Object is inactive');
    if (obj.fields.some((f) => f.apiName === input.apiName)) {
      throw conflict(`Field "${input.apiName}" already exists on ${obj.apiName}`, [{ field: 'apiName', message: 'Already in use' }]);
    }
    const type = input.type;
    const errors: { field: string; message: string }[] = [];

    const options = this.validated(optionsSchemaFor(type), input.options ?? null, 'options', errors);
    const settingsRes = parseFieldSettings(type, input.settings ?? {});
    if (!settingsRes.success) errors.push(...zodErrors(settingsRes.error, 'settings'));
    const settings = settingsRes.success ? settingsRes.data : {};
    const relation = this.validated(relationSchemaFor(type), input.relation ?? null, 'relation', errors);
    if (type === 'RELATION' && relation) {
      const target = (relation as { targetObject: string }).targetObject;
      if (target !== 'tenantMember' && !idx.object(target)) errors.push({ field: 'relation.targetObject', message: `Unknown object "${target}"` });
    }
    if (type === 'FORMULA' && !settings.expression) errors.push({ field: 'settings.expression', message: 'Formula fields need an expression' });
    let defaultValue: unknown = null;
    if (input.defaultValue !== undefined && input.defaultValue !== null && errors.length === 0) {
      const r = fieldValueSchema(type, { options: (options as { value: string }[] | null) ?? null, settings }).safeParse(input.defaultValue);
      if (!r.success) errors.push(...zodErrors(r.error, 'defaultValue'));
      else defaultValue = r.data;
    }
    if (errors.length) throw badRequest('Invalid field', errors);

    await this.dbs.withTenantTx(ctx, async (tx) => {
      const pos = await row<{ p: number }>(tx, sql`select coalesce(max(position), 0) + 1 as p from field_metadata where object_id = ${objectId}`);
      await this.insertField(
        tx, ctx.tenantId, objectId,
        {
          apiName: input.apiName, label: input.label, description: input.description ?? undefined, type, isNullable: input.isNullable, isUnique: input.isUnique, icon: input.icon ?? undefined,
          defaultValue: defaultValue ?? undefined, options: (options as StdFieldDef['options']) ?? undefined, settings,
          relation: (relation as StdFieldDef['relation']) ?? undefined,
        },
        { universalId: uuidv7(), isCustom: true, position: pos!.p },
      );
      if (settings.indexed === true) await this.ensureIndex(tx, obj, input.apiName);
    });
    await this.invalidate(ctx.tenantId);
    const f = (await this.index(ctx.tenantId)).field(obj.apiName, input.apiName);
    return f!;
  }

  private validated(schema: z.ZodType, value: unknown, path: string, errors: { field: string; message: string }[]): unknown {
    const r = schema.safeParse(value);
    if (!r.success) {
      errors.push(...zodErrors(r.error, path));
      return null;
    }
    return r.data ?? null;
  }

  private async ensureIndex(tx: Tx, obj: ObjectMeta, key: string): Promise<void> {
    await tx.execute(sql`select kasuwa_ensure_field_index(${obj.tableName}, ${key}, ${obj.storage === 'generic' ? obj.id : null})`);
  }

  private findField(idx: MetadataIndex, fieldId: string): { obj: ObjectMeta; field: FieldMeta } {
    for (const obj of idx.objects) {
      const field = obj.fields.find((f) => f.id === fieldId);
      if (field) return { obj, field };
    }
    throw notFound('Field not found');
  }

  async updateField(ctx: RequestContext, fieldId: string, raw: unknown): Promise<FieldMeta> {
    const parsed = UpdateFieldSchema.safeParse(raw);
    if (!parsed.success) throw badRequest('Invalid field', zodErrors(parsed.error));
    const p = parsed.data;
    const idx = await this.index(ctx.tenantId);
    const { obj, field } = this.findField(idx, fieldId);
    const errors: { field: string; message: string }[] = [];
    if (!field.isCustom) {
      const restricted = ['isNullable', 'isUnique', 'defaultValue', 'options', 'settings', 'position'].filter((k) => k in p);
      if (restricted.length) throw forbidden(`Only label, description, icon and isActive can change on standard fields (got ${restricted.join(', ')})`);
      if (field.isSystem && p.isActive === false) throw forbidden('System fields cannot be deactivated');
    }
    let options = field.options as unknown;
    if ('options' in p) options = this.validated(optionsSchemaFor(field.type), p.options ?? null, 'options', errors);
    let settings = field.settings;
    if (p.settings) {
      const r = parseFieldSettings(field.type, p.settings);
      if (!r.success) errors.push(...zodErrors(r.error, 'settings'));
      else settings = r.data;
    }
    let defaultValue = field.defaultValue;
    if ('defaultValue' in p && p.defaultValue !== null && p.defaultValue !== undefined) {
      const r = fieldValueSchema(field.type, { options: options as { value: string }[] | null, settings }).safeParse(p.defaultValue);
      if (!r.success) errors.push(...zodErrors(r.error, 'defaultValue'));
      else defaultValue = r.data;
    } else if ('defaultValue' in p) defaultValue = null;
    if (errors.length) throw badRequest('Invalid field', errors);

    await this.dbs.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update field_metadata set
        label = coalesce(${p.label ?? null}, label),
        description = case when ${'description' in p} then ${p.description ?? null} else description end,
        icon = case when ${'icon' in p} then ${p.icon ?? null} else icon end,
        is_active = coalesce(${p.isActive ?? null}, is_active),
        is_nullable = coalesce(${p.isNullable ?? null}, is_nullable),
        is_unique = coalesce(${p.isUnique ?? null}, is_unique),
        default_value = ${defaultValue === null || defaultValue === undefined ? null : JSON.stringify(defaultValue)}::jsonb,
        options = ${options ? JSON.stringify(options) : null}::jsonb,
        settings = ${JSON.stringify(settings)}::jsonb,
        position = coalesce(${p.position ?? null}, position),
        updated_at = now()
        where id = ${fieldId}`);
      if (field.isCustom && settings.indexed === true) await this.ensureIndex(tx, obj, field.apiName);
    });
    await this.invalidate(ctx.tenantId);
    return this.findField(await this.index(ctx.tenantId), fieldId).field;
  }

  async deleteField(ctx: RequestContext, fieldId: string): Promise<void> {
    const { obj, field } = this.findField(await this.index(ctx.tenantId), fieldId);
    if (!field.isCustom) throw forbidden('Standard fields cannot be deleted; deactivate them instead');
    if (obj.labelIdentifierField === field.apiName) throw conflict('This field is the label identifier of its object');
    const col = jsonColumnOf(obj);
    await this.dbs.withTenantTx(ctx, async (tx) => {
      // Drop the stored values too, so a re-created field of the same name starts empty.
      const where = obj.storage === 'generic' ? sql`object_id = ${obj.id}` : sql`true`;
      await tx.execute(sql`update ${sql.identifier(obj.tableName)} set ${sql.identifier(col)} = ${sql.identifier(col)} - ${field.apiName} where ${where}`);
      await tx.execute(sql`delete from field_metadata where id = ${fieldId}`);
    });
    await this.invalidate(ctx.tenantId);
  }
}
