import type { ObjectMetadata, RecordRow } from '@/lib/contracts';

/** Human label of a record from the object's label identifier field. */
export function recordLabel(meta: Pick<ObjectMetadata, 'labelIdentifierField'> | null | undefined, rec: RecordRow | undefined, fallback: string): string {
  const key = meta?.labelIdentifierField;
  const v = key ? rec?.[key] : undefined;
  if (v && typeof v === 'object') {
    const n = v as { firstName?: string; lastName?: string };
    return [n.firstName, n.lastName].filter(Boolean).join(' ') || fallback;
  }
  return typeof v === 'string' && v ? v : fallback;
}
