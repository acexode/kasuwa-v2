import { z } from 'zod';
import { FieldTypeSchema } from '../metadata/field-type';

/** Every manifest item carries a stable universalId so re-applies update in place and removals can be pruned. */
const universalId = z.string().uuid();
const apiName = z.string().regex(/^[a-z][a-zA-Z0-9_]{0,62}$/, 'api names start with a lowercase letter');
/** Matches the metadata engine: camelCase letters and digits only. */
const metaName = z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/, 'use camelCase letters and digits, starting with a letter');
const semver = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);

export const ManifestObjectFieldSchema = z.object({
  universalId,
  apiName: metaName,
  label: z.string().min(1),
  description: z.string().optional(),
  icon: z.string().optional(),
  type: FieldTypeSchema,
  isNullable: z.boolean().default(true),
  isUnique: z.boolean().default(false),
  defaultValue: z.unknown().optional(),
  options: z.array(z.object({ value: z.string(), label: z.string(), color: z.string().optional() })).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  /** Relation target: an object universalId or api name. */
  relation: z.object({ targetObject: z.string(), kind: z.enum(['MANY_TO_ONE', 'ONE_TO_MANY']), inverseFieldUniversalId: universalId.optional() }).optional(),
});
export type ManifestObjectField = z.infer<typeof ManifestObjectFieldSchema>;

export const ManifestObjectSchema = z.object({
  universalId,
  apiName: metaName,
  labelSingular: z.string().min(1),
  labelPlural: z.string().min(1),
  description: z.string().optional(),
  icon: z.string().optional(),
  labelIdentifierField: metaName.optional(),
  fields: z.array(ManifestObjectFieldSchema).default([]),
});
export type ManifestObject = z.infer<typeof ManifestObjectSchema>;

/** Fields an app adds to an object it does not own (standard or another app's). */
export const ManifestFieldExtensionSchema = z.object({
  universalId,
  targetObject: z.string(),
  field: ManifestObjectFieldSchema,
});

export const ManifestViewSchema = z.object({
  universalId,
  name: z.string().min(1),
  object: z.string(),
  type: z.enum(['TABLE', 'KANBAN', 'CALENDAR']).default('TABLE'),
  icon: z.string().optional(),
  fields: z.array(z.object({ field: z.string(), width: z.number().int().positive().optional(), visible: z.boolean().default(true) })).default([]),
  filter: z.unknown().optional(),
  sorts: z.array(z.object({ field: z.string(), direction: z.enum(['asc', 'desc']) })).default([]),
  groupBy: z.string().optional(),
});
export type ManifestView = z.infer<typeof ManifestViewSchema>;

export const ManifestWidgetSchema = z.object({
  universalId,
  title: z.string(),
  type: z.enum(['FIELDS', 'TIMELINE', 'RELATED_LIST', 'NOTES', 'TASKS', 'FILES', 'CUSTOM']),
  /** CUSTOM widgets render a front component. */
  frontComponentUniversalId: universalId.optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

export const ManifestPageLayoutSchema = z.object({
  universalId,
  name: z.string(),
  object: z.string(),
  tabs: z.array(z.object({ universalId, title: z.string(), icon: z.string().optional(), widgets: z.array(ManifestWidgetSchema).default([]) })).default([]),
});
export type ManifestPageLayout = z.infer<typeof ManifestPageLayoutSchema>;

export const ManifestNavigationItemSchema = z.object({
  universalId,
  label: z.string(),
  icon: z.string().optional(),
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('object'), object: z.string(), view: z.string().optional() }),
    z.object({ kind: z.literal('link'), url: z.string() }),
    z.object({ kind: z.literal('frontComponent'), frontComponentUniversalId: universalId }),
  ]),
  folder: z.string().optional(),
  position: z.number().int().default(0),
});

export const ManifestCommandItemSchema = z.object({
  universalId,
  label: z.string(),
  shortLabel: z.string().optional(),
  icon: z.string().optional(),
  /** What the command does: run a logic function or open a front component. */
  action: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('function'), logicFunctionUniversalId: universalId }),
    z.object({ kind: z.literal('frontComponent'), frontComponentUniversalId: universalId }),
  ]),
  /** Show on record pages or index pages of these objects; empty means global. */
  availability: z.object({ objects: z.array(z.string()).default([]), scope: z.enum(['global', 'single_record', 'bulk_records']).default('global') }).default({ objects: [], scope: 'global' }),
});

export const LogicFunctionTriggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('http'), universalId, path: z.string().regex(/^\/[A-Za-z0-9/_-]*$/), method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('POST'), isAuthRequired: z.boolean().default(true) }),
  z.object({ type: z.literal('cron'), universalId, schedule: z.string().regex(/^(\S+\s+){4}\S+$/, 'five-field cron expression') }),
  z.object({ type: z.literal('recordEvent'), universalId, event: z.string().regex(/^[a-z_*]+\.[a-z_*]+$/), object: z.string().optional(), fields: z.array(z.string()).optional() }),
  z.object({ type: z.literal('workflowAction'), universalId, label: z.string(), inputSchema: z.record(z.string(), z.unknown()).optional() }),
  z.object({ type: z.literal('aiTool'), universalId, name: apiName, description: z.string(), inputSchema: z.record(z.string(), z.unknown()) }),
]);
export type LogicFunctionTrigger = z.infer<typeof LogicFunctionTriggerSchema>;

export const ManifestLogicFunctionSchema = z.object({
  universalId,
  name: apiName,
  description: z.string().optional(),
  /** Bundled JavaScript (CommonJS) that exports `handler`. Filled by `kasuwa app build`. */
  code: z.string().optional(),
  /** Source path relative to the app root; resolved to `code` at build time. */
  source: z.string().optional(),
  timeoutMs: z.number().int().min(100).max(60_000).default(10_000),
  memoryMb: z.number().int().min(8).max(256).default(64),
  /** Hosts the function may reach with `ctx.fetch`. Empty means no network. */
  networkAllowlist: z.array(z.string()).default([]),
  triggers: z.array(LogicFunctionTriggerSchema).default([]),
});
export type ManifestLogicFunction = z.infer<typeof ManifestLogicFunctionSchema>;

export const ManifestRoleSchema = z.object({
  universalId,
  label: z.string(),
  description: z.string().optional(),
  canReadAll: z.boolean().default(false),
  canCreateAll: z.boolean().default(false),
  canUpdateAll: z.boolean().default(false),
  canSoftDeleteAll: z.boolean().default(false),
  canDestroyAll: z.boolean().default(false),
  permissionFlags: z.array(z.string()).default([]),
  objectPermissions: z.array(z.object({
    object: z.string(), canRead: z.boolean().default(false), canCreate: z.boolean().default(false),
    canUpdate: z.boolean().default(false), canSoftDelete: z.boolean().default(false), canDestroy: z.boolean().default(false),
  })).default([]),
  fieldPermissions: z.array(z.object({ object: z.string(), field: z.string(), canRead: z.boolean().default(true), canUpdate: z.boolean().default(false) })).default([]),
});
export type ManifestRole = z.infer<typeof ManifestRoleSchema>;

export const ManifestVariableSchema = z.object({
  universalId,
  key: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
  description: z.string().optional(),
  type: z.enum(['string', 'number', 'boolean', 'url']).default('string'),
  scope: z.enum(['workspace', 'user']).default('workspace'),
  isSecret: z.boolean().default(false),
  isRequired: z.boolean().default(false),
  defaultValue: z.string().optional(),
});
export type ManifestVariable = z.infer<typeof ManifestVariableSchema>;

/** Server variables are set by the platform operator (not the tenant admin), e.g. an OAuth client secret for the app's vendor. */
export const ManifestServerVariableSchema = ManifestVariableSchema.omit({ scope: true });

export const ManifestFrontComponentSchema = z.object({
  universalId,
  name: apiName,
  description: z.string().optional(),
  code: z.string().optional(),
  source: z.string().optional(),
  /** Slots it may be mounted in. */
  slots: z.array(z.enum(['record_widget', 'settings_page', 'command', 'side_panel'])).default(['record_widget']),
});
export type ManifestFrontComponent = z.infer<typeof ManifestFrontComponentSchema>;

export const ManifestSkillSchema = z.object({ universalId, name: apiName, label: z.string(), description: z.string(), content: z.string() });
export const ManifestAgentSchema = z.object({
  universalId, name: apiName, label: z.string(), description: z.string().optional(),
  systemPrompt: z.string(), modelTier: z.enum(['fast', 'balanced', 'best']).default('balanced'),
  tools: z.array(z.string()).default([]), skills: z.array(apiName).default([]),
});
export const ManifestMessagingProviderSchema = z.object({
  universalId, name: apiName, label: z.string(),
  channel: z.enum(['email', 'sms', 'whatsapp', 'chat', 'voice', 'social']),
  /** Functions that implement the provider contract (S6/S9 call these). */
  sendFunctionUniversalId: universalId,
  ingestFunctionUniversalId: universalId.optional(),
});
export const ManifestWebhookSchema = z.object({
  universalId, targetUrl: z.string().url(),
  events: z.array(z.string()).min(1), description: z.string().optional(),
});
export const ManifestTranslationsSchema = z.record(z.string(), z.record(z.string(), z.string()));

/** Hook values are logic function universalIds. healthCheck returns `{ ok: boolean, message? }`. */
export const ManifestHooksSchema = z.object({
  preInstall: z.string().uuid().optional(),
  postInstall: z.string().uuid().optional(),
  uninstall: z.string().uuid().optional(),
  healthCheck: z.string().uuid().optional(),
}).default({});

export const ManifestBillingSchema = z.discriminatedUnion('model', [
  z.object({ model: z.literal('free') }),
  z.object({ model: z.literal('recurring'), amountMinor: z.number().int().nonnegative(), currencyCode: z.string().regex(/^[A-Z]{3}$/), interval: z.enum(['month', 'year']), perSeat: z.boolean().default(false) }),
  z.object({ model: z.literal('metered'), unit: z.string(), creditsPerUnit: z.number().positive() }),
]);
export type ManifestBilling = z.infer<typeof ManifestBillingSchema>;

export const AppManifestSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  universalId,
  /** Package-style slug: lowercase, digits, dashes. */
  slug: z.string().regex(/^[a-z][a-z0-9-]{1,62}$/),
  name: z.string().min(1),
  description: z.string().default(''),
  version: semver,
  author: z.string().optional(),
  homepage: z.string().url().optional(),
  icon: z.string().optional(),
  category: z.string().optional(),
  objects: z.array(ManifestObjectSchema).default([]),
  fieldExtensions: z.array(ManifestFieldExtensionSchema).default([]),
  views: z.array(ManifestViewSchema).default([]),
  pageLayouts: z.array(ManifestPageLayoutSchema).default([]),
  navigationItems: z.array(ManifestNavigationItemSchema).default([]),
  commandItems: z.array(ManifestCommandItemSchema).default([]),
  logicFunctions: z.array(ManifestLogicFunctionSchema).default([]),
  frontComponents: z.array(ManifestFrontComponentSchema).default([]),
  /** The app's own role; at most one. Becomes a role with an `app` target. */
  role: ManifestRoleSchema.optional(),
  variables: z.array(ManifestVariableSchema).default([]),
  serverVariables: z.array(ManifestServerVariableSchema).default([]),
  skills: z.array(ManifestSkillSchema).default([]),
  agents: z.array(ManifestAgentSchema).default([]),
  messagingProviders: z.array(ManifestMessagingProviderSchema).default([]),
  webhooks: z.array(ManifestWebhookSchema).default([]),
  translations: ManifestTranslationsSchema.default({}),
  hooks: ManifestHooksSchema,
  billing: ManifestBillingSchema.default({ model: 'free' }),
});
export type AppManifest = z.infer<typeof AppManifestSchema>;
export type AppManifestInput = z.input<typeof AppManifestSchema>;

/** Collections whose items are tracked by universalId. */
export const MANIFEST_COLLECTIONS = [
  'objects', 'fieldExtensions', 'views', 'pageLayouts', 'navigationItems', 'commandItems', 'logicFunctions',
  'frontComponents', 'variables', 'serverVariables', 'skills', 'agents', 'messagingProviders', 'webhooks',
] as const;
export type ManifestCollection = (typeof MANIFEST_COLLECTIONS)[number];

/** Cross-reference and uniqueness checks the structural schema cannot express. Returns human-readable problems. */
export function validateManifestIntegrity(m: AppManifest): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  const note = (id: string, where: string) => {
    const prev = seen.get(id);
    if (prev) problems.push(`duplicate universalId ${id} (${prev} and ${where})`);
    else seen.set(id, where);
  };
  note(m.universalId, 'app');
  for (const c of MANIFEST_COLLECTIONS) for (const [i, item] of (m[c] as { universalId: string }[]).entries()) note(item.universalId, `${c}[${i}]`);
  for (const o of m.objects) for (const f of o.fields) note(f.universalId, `objects.${o.apiName}.${f.apiName}`);
  for (const l of m.pageLayouts) for (const t of l.tabs) { note(t.universalId, `pageLayouts.${l.name}.tab`); for (const w of t.widgets) note(w.universalId, `pageLayouts.${l.name}.widget`); }
  for (const f of m.logicFunctions) for (const t of f.triggers) note(t.universalId, `logicFunctions.${f.name}.trigger`);
  if (m.role) note(m.role.universalId, 'role');

  const fnIds = new Set(m.logicFunctions.map((f) => f.universalId));
  const fcIds = new Set(m.frontComponents.map((f) => f.universalId));
  const dupNames = (xs: { name?: string; apiName?: string }[], label: string) => {
    const s = new Set<string>();
    for (const x of xs) {
      const n = (x.name ?? x.apiName)!;
      if (s.has(n)) problems.push(`duplicate ${label} name "${n}"`);
      s.add(n);
    }
  };
  dupNames(m.logicFunctions, 'logic function');
  dupNames(m.frontComponents, 'front component');
  dupNames(m.objects, 'object');
  for (const o of m.objects) dupNames(o.fields, `field on ${o.apiName}`);
  for (const [k, v] of Object.entries(m.hooks)) if (v && !fnIds.has(v)) problems.push(`hook ${k} references unknown logic function ${v}`);
  for (const c of m.commandItems) {
    if (c.action.kind === 'function' && !fnIds.has(c.action.logicFunctionUniversalId)) problems.push(`command "${c.label}" references unknown logic function`);
    if (c.action.kind === 'frontComponent' && !fcIds.has(c.action.frontComponentUniversalId)) problems.push(`command "${c.label}" references unknown front component`);
  }
  for (const n of m.navigationItems) if (n.target.kind === 'frontComponent' && !fcIds.has(n.target.frontComponentUniversalId)) problems.push(`navigation item "${n.label}" references unknown front component`);
  for (const l of m.pageLayouts) for (const t of l.tabs) for (const w of t.widgets) {
    if (w.type === 'CUSTOM' && (!w.frontComponentUniversalId || !fcIds.has(w.frontComponentUniversalId))) problems.push(`widget "${w.title}" needs a known frontComponentUniversalId`);
  }
  for (const p of m.messagingProviders) if (!fnIds.has(p.sendFunctionUniversalId)) problems.push(`messaging provider ${p.name} references unknown send function`);
  const varKeys = new Set<string>();
  for (const v of [...m.variables, ...m.serverVariables]) {
    if (varKeys.has(v.key)) problems.push(`duplicate variable ${v.key}`);
    varKeys.add(v.key);
  }
  for (const v of m.variables) if (v.isSecret && v.defaultValue !== undefined) problems.push(`secret variable ${v.key} must not have a default value`);
  return problems;
}

export class ManifestError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid app manifest:\n- ${problems.join('\n- ')}`);
  }
}

/** Parses and checks a manifest; throws ManifestError listing every problem. */
export function parseAppManifest(input: unknown): AppManifest {
  const res = AppManifestSchema.safeParse(input);
  if (!res.success) throw new ManifestError(res.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`));
  const problems = validateManifestIntegrity(res.data);
  if (problems.length) throw new ManifestError(problems);
  return res.data;
}

export type RequestedPermissions = {
  flags: string[];
  objectAccess: { object: string; actions: string[] }[];
  broad: string[];
  network: string[];
  secrets: string[];
};

/** Permission summary shown on the install screen. */
export function summarizeRequestedPermissions(m: AppManifest): RequestedPermissions {
  const r = m.role;
  const broad: string[] = [];
  if (r?.canReadAll) broad.push('read all records');
  if (r?.canCreateAll) broad.push('create records in all objects');
  if (r?.canUpdateAll) broad.push('update all records');
  if (r?.canSoftDeleteAll) broad.push('delete records in all objects');
  if (r?.canDestroyAll) broad.push('permanently destroy records in all objects');
  return {
    flags: r?.permissionFlags ?? [],
    objectAccess: (r?.objectPermissions ?? []).map((p) => ({
      object: p.object,
      actions: (['canRead', 'canCreate', 'canUpdate', 'canSoftDelete', 'canDestroy'] as const).filter((k) => p[k]).map((k) => k.slice(3).toLowerCase()),
    })),
    broad,
    network: [...new Set(m.logicFunctions.flatMap((f) => f.networkAllowlist))].sort(),
    secrets: m.variables.filter((v) => v.isSecret).map((v) => v.key),
  };
}
