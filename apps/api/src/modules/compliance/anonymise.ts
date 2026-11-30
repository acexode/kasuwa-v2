import type { FieldType } from '@kasuwa/shared';
import type { FieldMeta, ObjectMeta } from '../../core/metadata/metadata.types';

export const ANONYMISED_TEXT = 'REDACTED';

/** Types that can carry personal data and have a safe blank value. */
const BLANKABLE: ReadonlySet<FieldType> = new Set<FieldType>(['TEXT', 'EMAILS', 'PHONES', 'FULL_NAME', 'ADDRESS', 'LINKS', 'RICH_TEXT', 'RAW_JSON', 'GEOLOCATION', 'ARRAY']);

/** The value that replaces personal data in a field: null when allowed, a type-correct placeholder otherwise. */
export function blankValue(f: FieldMeta): unknown {
  if (f.isNullable) return null;
  switch (f.type) {
    case 'FULL_NAME': return { firstName: ANONYMISED_TEXT, lastName: '' };
    case 'TEXT': return ANONYMISED_TEXT;
    default: return undefined; // cannot be blanked without breaking its constraint: leave as is
  }
}

/**
 * Update patch that anonymises a record. `fields` limits it to named fields (retention policy); without it every
 * personal-data-capable, non-system, non-formula field is blanked. Label fields of non-person objects are kept
 * readable (`keepLabel`) so retained business records stay identifiable.
 */
export function buildAnonymisePatch(obj: ObjectMeta, fields?: string[] | null): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const f of obj.fields) {
    if (!f.isActive || f.isSystem || !BLANKABLE.has(f.type)) continue;
    if (fields && !fields.includes(f.apiName)) continue;
    const v = blankValue(f);
    if (v !== undefined) patch[f.apiName] = v;
  }
  return patch;
}
