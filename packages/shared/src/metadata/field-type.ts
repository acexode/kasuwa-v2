import { z } from 'zod';

export const FIELD_TYPES = [
  'TEXT', 'NUMBER', 'NUMERIC', 'BOOLEAN', 'DATE', 'DATE_TIME', 'SELECT', 'MULTI_SELECT', 'RATING',
  'CURRENCY', 'ADDRESS', 'EMAILS', 'PHONES', 'LINKS', 'FULL_NAME', 'ACTOR', 'RICH_TEXT', 'FILES',
  'ARRAY', 'RAW_JSON', 'UUID', 'RELATION', 'MORPH_RELATION', 'POSITION', 'FORMULA', 'DURATION', 'GEOLOCATION',
] as const;

export type FieldType = (typeof FIELD_TYPES)[number];
export const FieldTypeSchema = z.enum(FIELD_TYPES);

/** Constant-style access (`FieldTypes.TEXT`) without a runtime enum. */
export const FieldTypes = Object.fromEntries(FIELD_TYPES.map((t) => [t, t])) as { [K in FieldType]: K };

// ---- composite values (stored as JSON objects) ----

const nullableText = z.string().nullable().optional();

/** Money is stored as minor units in a string so bigint amounts survive JSON. */
export const CurrencyValueSchema = z.object({
  amountMinor: z.union([z.string().regex(/^-?\d+$/), z.number().int()]).transform((v) => String(v)),
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
});
export type CurrencyValue = { amountMinor: string; currencyCode: string };

export const AddressValueSchema = z.object({
  street1: nullableText,
  street2: nullableText,
  landmark: nullableText,
  city: nullableText,
  lga: nullableText,
  state: nullableText,
  postcode: nullableText,
  country: nullableText,
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
});
export type AddressValue = z.infer<typeof AddressValueSchema>;

export const EmailsValueSchema = z.object({
  primaryEmail: z.string().max(320).nullable().optional(),
  additionalEmails: z.array(z.string().max(320)).default([]),
});
export type EmailsValue = z.infer<typeof EmailsValueSchema>;

export const PhonesValueSchema = z.object({
  primaryPhoneNumber: z.string().max(32).nullable().optional(),
  primaryPhoneCountryCode: z.string().max(8).nullable().optional(),
  primaryPhoneCallingCode: z.string().max(8).nullable().optional(),
  additionalPhones: z
    .array(
      z.object({
        number: z.string().max(32),
        countryCode: z.string().max(8).nullable().optional(),
        callingCode: z.string().max(8).nullable().optional(),
      }),
    )
    .default([]),
});
export type PhonesValue = z.infer<typeof PhonesValueSchema>;

const LinkItem = z.object({ url: z.string().max(2048), label: nullableText });
export const LinksValueSchema = z.object({
  primaryLinkUrl: z.string().max(2048).nullable().optional(),
  primaryLinkLabel: nullableText,
  secondaryLinks: z.array(LinkItem).default([]),
});
export type LinksValue = z.infer<typeof LinksValueSchema>;

export const FullNameValueSchema = z.object({
  firstName: z.string().max(200).default(''),
  lastName: z.string().max(200).default(''),
});
export type FullNameValue = z.infer<typeof FullNameValueSchema>;

export const ACTOR_SOURCES = ['MANUAL', 'API', 'IMPORT', 'WORKFLOW', 'AGENT', 'SYSTEM', 'EMAIL', 'CALENDAR'] as const;
export const ActorValueSchema = z.object({
  source: z.enum(ACTOR_SOURCES),
  id: z.string().nullable().optional(),
  name: z.string().default(''),
});
export type ActorValue = { source: (typeof ACTOR_SOURCES)[number]; id?: string | null; name: string };

export const RichTextValueSchema = z.object({
  blocknote: z.string().nullable().optional(),
  markdown: z.string().nullable().optional(),
});
export type RichTextValue = z.infer<typeof RichTextValueSchema>;

export const FilesValueSchema = z.array(
  z.object({
    fileId: z.string(),
    label: z.string().default(''),
    size: z.number().int().nonnegative().optional(),
    mimeType: z.string().optional(),
  }),
);
export type FilesValue = z.infer<typeof FilesValueSchema>;

/** Position on the map. `accuracy` is in metres. */
export const GeolocationValueSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().nullable().optional(),
});
export type GeolocationValue = z.infer<typeof GeolocationValueSchema>;

export const MorphRelationValueSchema = z.object({ object: z.string(), id: z.string().uuid() });

/** Config of a many-to-one RELATION field: the column/key holds the target record id. */
export const RelationConfigSchema = z.object({
  kind: z.literal('MANY_TO_ONE').default('MANY_TO_ONE'),
  targetObject: z.string().min(1),
  onDelete: z.enum(['SET_NULL', 'RESTRICT']).default('SET_NULL'),
});
export type RelationConfig = z.infer<typeof RelationConfigSchema>;

/** Sub-field kinds allowed in filter/sort/aggregate paths such as `name.firstName`. */
export type SubfieldKind = 'text' | 'numeric' | 'boolean' | 'json';

export const COMPOSITE_SUBFIELDS: Partial<Record<FieldType, Record<string, SubfieldKind>>> = {
  CURRENCY: { amountMinor: 'numeric', currencyCode: 'text' },
  ADDRESS: {
    street1: 'text', street2: 'text', landmark: 'text', city: 'text', lga: 'text', state: 'text',
    postcode: 'text', country: 'text', lat: 'numeric', lng: 'numeric',
  },
  EMAILS: { primaryEmail: 'text', additionalEmails: 'json' },
  PHONES: {
    primaryPhoneNumber: 'text', primaryPhoneCountryCode: 'text', primaryPhoneCallingCode: 'text', additionalPhones: 'json',
  },
  LINKS: { primaryLinkUrl: 'text', primaryLinkLabel: 'text', secondaryLinks: 'json' },
  FULL_NAME: { firstName: 'text', lastName: 'text' },
  ACTOR: { source: 'text', id: 'text', name: 'text' },
  RICH_TEXT: { markdown: 'text' },
  MORPH_RELATION: { object: 'text', id: 'text' },
  GEOLOCATION: { lat: 'numeric', lng: 'numeric', accuracy: 'numeric' },
};

/** Postgres storage class of a field value (drives casts, sort and aggregate typing). */
export type StorageKind = 'text' | 'uuid' | 'numeric' | 'boolean' | 'timestamptz' | 'date' | 'float' | 'json';

export function storageKind(type: FieldType): StorageKind {
  switch (type) {
    case 'TEXT':
    case 'SELECT':
      return 'text';
    case 'UUID':
    case 'RELATION':
      return 'uuid';
    case 'NUMBER':
    case 'NUMERIC':
    case 'RATING':
    case 'DURATION':
      return 'numeric';
    case 'BOOLEAN':
      return 'boolean';
    case 'DATE_TIME':
      return 'timestamptz';
    case 'DATE':
      return 'date';
    case 'POSITION':
      return 'float';
    default:
      return 'json';
  }
}

export const isCompositeType = (t: FieldType): boolean => t in COMPOSITE_SUBFIELDS;
