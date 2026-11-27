'use client';

import { useQuery } from '@tanstack/react-query';
import { AiRecordActions } from '@/features/ai/record-actions';
import { BlueprintTransitionBar } from '@/features/workflows/blueprint-transition-bar';
import type { TransitionDef } from '@/features/workflows/api';
import { api, getTenant } from '@/lib/api';
import type { FieldMetadata, ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';

/** Select fields of an object that have blueprint transitions configured (deduplicated, in field order). */
export function useBlueprintFields(object: string, fields: FieldMetadata[]): FieldMetadata[] {
  const defs = useQuery({
    queryKey: qk(getTenant(), 'wf', 'blueprint-fields', object),
    queryFn: async () => (await api.get<ListResponse<TransitionDef>>('/blueprint/transitions', { query: { object } })).data,
    staleTime: 60_000,
  });
  const gated = new Set((defs.data ?? []).map((d) => d.field));
  return fields.filter((f) => f.type === 'SELECT' && gated.has(f.apiName));
}

/** The AI buttons that live in the record header. */
export function RecordHeaderActions({ object, id, label }: { object: string; id: string; label: string }) {
  return (
    <div className="flex items-center gap-1">
      <AiRecordActions object={object} id={id} label={label} />
    </div>
  );
}

/** One transition bar per gated select field; renders nothing for objects without a blueprint. */
export function RecordBlueprintBars({ object, id, fields, onChanged }: { object: string; id: string; fields: FieldMetadata[]; onChanged?: () => void }) {
  const gated = useBlueprintFields(object, fields);
  if (!gated.length) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="blueprint-bars">
      {gated.map((f) => (
        <BlueprintTransitionBar
          key={f.id}
          object={object}
          recordId={id}
          field={f.apiName}
          optionLabels={Object.fromEntries((f.options ?? []).map((o) => [o.value, o.label]))}
          onChanged={onChanged}
        />
      ))}
    </div>
  );
}
