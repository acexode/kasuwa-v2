import { z } from 'zod';
import {
  ActorValueSchema, AddressValueSchema, CurrencyValueSchema, EmailsValueSchema, FilesValueSchema,
  FullNameValueSchema, GeolocationValueSchema, LinksValueSchema, MorphRelationValueSchema, PhonesValueSchema, RichTextValueSchema,
  RelationConfigSchema, type FieldType,
} from './field-type';

export const SelectOptionSchema = z.object({
  value: z.string().min(1).max(100),
  label: z.string().min(1).max(200),
  color: z.string().max(32).optional(),
  position: z.number().int().optional(),
  /** Used by pipeline stages (K5); ignored elsewhere. */
  probability: z.number().min(0).max(100).optional(),
});
export type SelectOption = z.infer<typeof SelectOptionSchema>;

const SelectOptions = z
  .array(SelectOptionSchema)
  .min(1)
  .max(200)
  .refine((o) => new Set(o.map((x) => x.value)).size === o.length, 'Option values must be unique');

const NumberSettings = z.object({
  kind: z.enum(['int', 'float', 'bigint']).default('float'),
  decimals: z.number().int().min(0).max(10).optional(),
  percent: z.boolean().optional(),
});
const NumericSettings = z.object({
  precision: z.number().int().min(1).max(38).default(18),
  scale: z.number().int().min(0).max(18).default(2),
});
const RatingSettings = z.object({ max: z.number().int().min(1).max(10).default(5) });
const CurrencySettings = z.object({ defaultCurrency: z.string().regex(/^[A-Z]{3}$/).optional() });
/** Auto-number: prefix + zero-padded per-tenant sequence, assigned when the record is created. */
export const AutoNumberSettingsSchema = z.object({
  prefix: z.string().max(32).optional(),
  padding: z.number().int().min(0).max(12).optional(),
  start: z.number().int().min(0).optional(),
});
export type AutoNumberSettings = z.infer<typeof AutoNumberSettingsSchema>;
const TextSettings = z.object({
  maxLength: z.number().int().min(1).max(100000).optional(),
  multiline: z.boolean().optional(),
  autoNumber: AutoNumberSettingsSchema.optional(),
});

export const ROLLUP_OPS = ['count', 'sum', 'avg', 'min', 'max'] as const;
/** `settings.rollup` of a FORMULA field: aggregate over child records that point back at this object. Matches `modules/formula`. */
export const RollupSettingsSchema = z.object({
  childObject: z.string().min(1),
  /** RELATION field on the child that targets this object. */
  relationField: z.string().min(1),
  op: z.enum(ROLLUP_OPS),
  /** Child field to aggregate (omit for count). */
  field: z.string().optional(),
  filter: z.record(z.string(), z.unknown()).optional(),
});
export type RollupSettings = z.infer<typeof RollupSettingsSchema>;
const FormulaSettings = z
  .object({
    expression: z.string().min(1).optional(),
    rollup: RollupSettingsSchema.optional(),
    resultType: z.string().optional(),
    stored: z.boolean().optional(),
  })
  .refine((s) => s.expression !== undefined || s.rollup !== undefined, { message: 'A formula needs an expression or a rollup', path: ['expression'] });
const Loose = z.object({}).loose();

/** Settings common to every type. `indexed` asks the engine for an expression index on custom fields. */
const CommonSettings = z.object({ indexed: z.boolean().optional(), encrypted: z.boolean().optional() }).loose();

const SETTINGS: Partial<Record<FieldType, z.ZodType>> = {
  TEXT: TextSettings,
  NUMBER: NumberSettings,
  NUMERIC: NumericSettings,
  RATING: RatingSettings,
  CURRENCY: CurrencySettings,
  FORMULA: FormulaSettings,
};

/** Validates (and normalises) `settings` for a field type; common keys are always allowed. */
export function parseFieldSettings(type: FieldType, settings: unknown): z.ZodSafeParseResult<Record<string, unknown>> {
  const schema = (SETTINGS[type] ?? Loose) as z.ZodType<Record<string, unknown>>;
  const common = CommonSettings.safeParse(settings ?? {});
  if (!common.success) return common as z.ZodSafeParseResult<Record<string, unknown>>;
  const specific = schema.safeParse(settings ?? {});
  if (!specific.success) return specific;
  return { success: true, data: { ...common.data, ...specific.data } } as z.ZodSafeParseResult<Record<string, unknown>>;
}

/** Validates the `options` payload: required for SELECT/MULTI_SELECT, forbidden elsewhere. */
export function optionsSchemaFor(type: FieldType): z.ZodType {
  if (type === 'SELECT' || type === 'MULTI_SELECT') return SelectOptions;
  return z.null().optional();
}

export function relationSchemaFor(type: FieldType): z.ZodType {
  if (type === 'RELATION') return RelationConfigSchema;
  if (type === 'MORPH_RELATION') return z.object({ targetObjects: z.array(z.string()).optional() }).optional();
  return z.null().optional();
}

type ValueCtx = { options?: { value: string }[] | null; settings?: Record<string, unknown> | null };

/** Zod schema for one field's value as accepted on write. `null` is handled by the caller via nullability. */
export function fieldValueSchema(type: FieldType, ctx: ValueCtx = {}): z.ZodType {
  const settings = ctx.settings ?? {};
  const optionValues = (ctx.options ?? []).map((o) => o.value);
  switch (type) {
    case 'TEXT': {
      const max = typeof settings.maxLength === 'number' ? settings.maxLength : 100000;
      return z.string().max(max);
    }
    case 'NUMBER':
      return settings.kind === 'int' || settings.kind === 'bigint' ? z.number().int() : z.number();
    case 'NUMERIC':
      return z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/)]).transform((v) => String(v));
    case 'BOOLEAN':
      return z.boolean();
    case 'DATE':
      return z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
    case 'DATE_TIME':
      return z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Expected an ISO 8601 date-time');
    case 'SELECT':
      return optionValues.length ? z.enum(optionValues as [string, ...string[]]) : z.string();
    case 'MULTI_SELECT':
      return z.array(optionValues.length ? z.enum(optionValues as [string, ...string[]]) : z.string());
    case 'RATING':
      return z.number().int().min(1).max(typeof settings.max === 'number' ? settings.max : 5);
    case 'CURRENCY':
      return CurrencyValueSchema;
    case 'ADDRESS':
      return AddressValueSchema;
    case 'EMAILS':
      return EmailsValueSchema;
    case 'PHONES':
      return PhonesValueSchema;
    case 'LINKS':
      return LinksValueSchema;
    case 'FULL_NAME':
      return FullNameValueSchema;
    case 'ACTOR':
      return ActorValueSchema;
    case 'RICH_TEXT':
      return RichTextValueSchema;
    case 'FILES':
      return FilesValueSchema;
    case 'ARRAY':
      return z.array(z.unknown());
    case 'RAW_JSON':
      return z.unknown();
    case 'UUID':
    case 'RELATION':
      return z.string().uuid();
    case 'MORPH_RELATION':
      return MorphRelationValueSchema;
    case 'POSITION':
      return z.number();
    case 'DURATION':
      return z.number().min(0).finite();
    case 'GEOLOCATION':
      return GeolocationValueSchema;
    case 'FORMULA':
      return z.never();
  }
}
