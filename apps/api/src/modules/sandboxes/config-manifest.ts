import { ManifestFieldExtensionSchema, ManifestObjectSchema, stableManifestStringify, uuidv5 } from '@kasuwa/shared';
import { createHash } from 'node:crypto';
import { z } from 'zod';

/**
 * Tenant configuration manifest (`kasuwa-config/1`). Objects, their fields and field extensions use the S8 app
 * manifest item schemas (every item carries a `universalId`). Views, workflows and roles are added in the same style.
 * Items are matched between two tenants by api name (universal ids differ for anything created independently); a
 * deploy stamps the source `universalId` onto what it creates, so later exports from either side line up.
 */
export const CONFIG_FORMAT = 'kasuwa-config';

export const ConfigViewSchema = z.object({
  universalId: z.string().uuid(),
  name: z.string().min(1),
  object: z.string(),
  type: z.enum(['TABLE', 'KANBAN', 'CALENDAR', 'LIST', 'MAP']).default('TABLE'),
  icon: z.string().nullish(),
  fields: z.array(z.object({ field: z.string(), width: z.number().nullish(), visible: z.boolean().default(true) })).default([]),
  filter: z.record(z.string(), z.unknown()).default({}),
  sorts: z.array(z.object({ field: z.string(), dir: z.enum(['asc', 'desc']) })).default([]),
  groupBy: z.array(z.record(z.string(), z.unknown())).default([]),
  settings: z.record(z.string(), z.unknown()).default({}),
});
export type ConfigView = z.infer<typeof ConfigViewSchema>;

export const ConfigWorkflowSchema = z.object({
  universalId: z.string().uuid(),
  name: z.string().min(1),
  description: z.string().nullish(),
  /** The published definition; null when the workflow was never published (then only a draft is created). */
  definition: z.object({ trigger: z.unknown(), steps: z.unknown() }),
  active: z.boolean().default(false),
});
export type ConfigWorkflow = z.infer<typeof ConfigWorkflowSchema>;

export const ConfigRoleSchema = z.object({
  universalId: z.string().uuid(),
  label: z.string().min(1),
  description: z.string().nullish(),
  canReadAll: z.boolean().default(false), canCreateAll: z.boolean().default(false), canUpdateAll: z.boolean().default(false),
  canSoftDeleteAll: z.boolean().default(false), canDestroyAll: z.boolean().default(false), canUpdateSettings: z.boolean().default(false),
  accessAllProgrammes: z.boolean().default(false),
  flags: z.array(z.string()).default([]),
  objectPermissions: z.array(z.object({ object: z.string(), canRead: z.boolean().nullable(), canCreate: z.boolean().nullable(), canUpdate: z.boolean().nullable(), canSoftDelete: z.boolean().nullable(), canDestroy: z.boolean().nullable() })).default([]),
});
export type ConfigRole = z.infer<typeof ConfigRoleSchema>;

export const ConfigManifestSchema = z.object({
  format: z.literal(CONFIG_FORMAT),
  version: z.literal(1),
  exportedAt: z.string(),
  objects: z.array(ManifestObjectSchema).default([]),
  fieldExtensions: z.array(ManifestFieldExtensionSchema).default([]),
  views: z.array(ConfigViewSchema).default([]),
  workflows: z.array(ConfigWorkflowSchema).default([]),
  roles: z.array(ConfigRoleSchema).default([]),
  /** Masked sample records by object api name; only present when the export asked for them. */
  sample: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))).optional(),
});
export type ConfigManifest = z.infer<typeof ConfigManifestSchema>;

export const viewUniversalId = (object: string, name: string): string => uuidv5(`view:${object}:${name}`);
export const workflowUniversalId = (name: string): string => uuidv5(`workflow:${name}`);

/* ---------------- diff ---------------- */

export type ConfigChange = { collection: 'objects' | 'objects.fields' | 'fieldExtensions' | 'views' | 'workflows' | 'roles'; key: string; op: 'create' | 'update' | 'delete'; destructive: boolean; note?: string };
export type ConfigDiff = { changes: ConfigChange[]; summary: { create: number; update: number; delete: number }; isEmpty: boolean; hasDestructive: boolean };

/** Comparable form of an item: identity fields that legitimately differ between tenants are dropped. */
const norm = (v: unknown): string => stableManifestStringify(JSON.parse(JSON.stringify(v, (k, x) => (k === 'universalId' || k === 'inverseFieldUniversalId' ? undefined : x))));

type Keyed = Map<string, unknown>;
function index(m: ConfigManifest): Record<ConfigChange['collection'], Keyed> {
  return {
    objects: new Map(m.objects.map(({ fields: _f, ...o }) => [o.apiName, o])),
    'objects.fields': new Map(m.objects.flatMap((o) => o.fields.map((f) => [`${o.apiName}.${f.apiName}`, f] as const))),
    fieldExtensions: new Map(m.fieldExtensions.map((e) => [`${e.targetObject}.${e.field.apiName}`, e.field])),
    views: new Map(m.views.map((v) => [`${v.object}/${v.name}`, v])),
    workflows: new Map(m.workflows.map((w) => [w.name, w])),
    roles: new Map(m.roles.map((r) => [r.label, r])),
  };
}

/**
 * What deploying `source` onto a tenant currently exporting `target` would do. Removals (in target, not in source)
 * are listed so the admin sees them, but a deploy never applies them: it is additive by design.
 */
export function diffConfig(source: ConfigManifest, target: ConfigManifest): ConfigDiff {
  const a = index(target);
  const b = index(source);
  const changes: ConfigChange[] = [];
  for (const col of Object.keys(b) as ConfigChange['collection'][]) {
    for (const [key, item] of b[col]) {
      const old = a[col].get(key);
      if (!old) changes.push({ collection: col, key, op: 'create', destructive: false });
      else if (norm(old) !== norm(item)) {
        const typeChanged = (col === 'objects.fields' || col === 'fieldExtensions') && (old as { type?: string }).type !== (item as { type?: string }).type;
        changes.push({ collection: col, key, op: 'update', destructive: typeChanged, ...(typeChanged ? { note: 'Field type changes are not applied; change the type by hand after checking the data.' } : {}) });
      }
    }
    for (const key of a[col].keys()) if (!b[col].has(key)) changes.push({ collection: col, key, op: 'delete', destructive: true, note: 'Not applied: deploys never remove configuration.' });
  }
  const count = (op: ConfigChange['op']) => changes.filter((c) => c.op === op).length;
  return { changes, summary: { create: count('create'), update: count('update'), delete: count('delete') }, isEmpty: changes.length === 0, hasDestructive: changes.some((c) => c.destructive) };
}

/** Changes that a deploy would actually apply. */
export const applicable = (d: ConfigDiff): ConfigChange[] => d.changes.filter((c) => c.op !== 'delete' && !(c.destructive && c.op === 'update'));

/* ---------------- masked sample data ---------------- */

const h = (s: string): string => createHash('sha256').update(s).digest('hex');
const PII_TEXT = /(name|email|phone|mobile|address|street|nin|bvn|passport|account|iban|swift|tin|rc)/i;

/**
 * Deterministic masking: the same input always masks to the same output (so duplicates stay duplicates), and nothing
 * real survives. Relations, rich text and files are dropped (their targets are not copied into the sandbox).
 */
export function maskRecord(record: Record<string, unknown>, fields: { apiName: string; type: string }[], seq: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = record[f.apiName];
    if (v === null || v === undefined) continue;
    const tag = h(`${f.apiName}:${JSON.stringify(v)}`).slice(0, 6);
    switch (f.type) {
      case 'EMAILS': out[f.apiName] = { primaryEmail: `sample.${tag}@example.invalid`, additionalEmails: [] }; break;
      case 'PHONES': out[f.apiName] = { primaryPhoneNumber: `0800${String(parseInt(tag, 16) % 10_000_000).padStart(7, '0')}`, primaryPhoneCountryCode: 'NG', primaryPhoneCallingCode: '+234', additionalPhones: [] }; break;
      case 'FULL_NAME': out[f.apiName] = { firstName: 'Sample', lastName: `Person ${seq}` }; break;
      case 'ADDRESS': out[f.apiName] = { street1: `${seq} Sample Street`, city: (v as { city?: string }).city ?? 'Lagos', country: (v as { country?: string }).country ?? 'Nigeria' }; break;
      case 'LINKS': out[f.apiName] = { primaryLinkUrl: `https://example.invalid/${tag}`, primaryLinkLabel: '', secondaryLinks: [] }; break;
      case 'TEXT': out[f.apiName] = PII_TEXT.test(f.apiName) ? `Sample ${f.apiName} ${seq}` : v; break;
      case 'RELATION': case 'MORPH_RELATION': case 'RICH_TEXT': case 'FILES': case 'RAW_JSON': case 'ACTOR': case 'UUID': case 'POSITION': break;
      default: out[f.apiName] = v;
    }
  }
  return out;
}
