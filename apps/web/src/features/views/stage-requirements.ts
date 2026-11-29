import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { isEmptyValue } from '@/features/fields/field-display';
import type { Stage } from '@/features/sales/api';
import type { GateItem } from './stage-gate-panel';

/**
 * Items the target stage asks for that this deal still lacks: its checklist, then each required field that is empty.
 * Required fields only apply to forward moves (the server never blocks moving back or to Lost); the checklist is
 * asked for on any move into the stage, as before.
 */
export function gateItemsFor(stages: Stage[], toKey: string, row: RecordRow, fromKey: string | null, fields: FieldMetadata[]): GateItem[] {
  const to = stages.find((s) => s.key === toKey);
  if (!to) return [];
  const items: GateItem[] = to.checklist.map((c) => ({ id: c.id, label: c.label }));
  const from = stages.findIndex((s) => s.key === fromKey);
  const backwards = from >= 0 && stages.findIndex((s) => s.key === toKey) < from;
  if (to.type === 'LOST' || backwards) return items;
  for (const api of to.requiredFields ?? []) {
    if (!isEmptyValue(row[api])) continue;
    const f = fields.find((x) => x.apiName === api);
    items.push({ id: `field:${api}`, label: f?.label ?? api, field: api });
  }
  return items;
}

/** Count shown on the lock badge: checklist steps plus required fields. */
export function gateSize(stage: Pick<Stage, 'checklist' | 'requiredFields'>): number {
  return stage.checklist.length + (stage.requiredFields?.length ?? 0);
}
