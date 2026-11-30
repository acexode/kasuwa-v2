'use client';

import type { FieldMetadata } from '@/lib/contracts';
import { RecordChip } from '@/features/fields/chips';
import { labelSearchPaths, RefPicker, searchFilterFor } from '@/features/fields/pickers';
import { refTarget } from '@/features/fields/targets';

export { labelSearchPaths, searchFilterFor };

/** Target object api name of a RELATION field, or null when it points at something without a record page (members, programmes). */
export function relationTarget(field: Pick<FieldMetadata, 'type' | 'relation'>): string | null {
  const t = refTarget({ ...field, apiName: '', settings: null });
  return field.type === 'RELATION' && t?.kind === 'record' ? t.object : null;
}

/** Read-only display: the target record's label as a chip. */
export function RelationValue({ target, id }: { target: string; id: unknown }) {
  if (typeof id !== 'string' || !id) return <span className="text-fg-subtle">–</span>;
  return <RecordChip object={target} id={id} />;
}

type EditorProps = { field: FieldMetadata; value: unknown; onCommit: (v: unknown) => void; onCancel: () => void };

/** Inline editor: a searchable picker over the target object's records. Picking commits; Clear sets null. */
export function RelationEditor({ field, value, onCommit, onCancel }: EditorProps) {
  const target = relationTarget(field) ?? '';
  return <RefPicker target={{ kind: 'record', object: target }} label={field.label} value={typeof value === 'string' && value ? value : null} onChange={onCommit} onCancel={onCancel} />;
}
