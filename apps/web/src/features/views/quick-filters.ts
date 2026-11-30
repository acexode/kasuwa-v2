import type { FieldMetadata } from '@/lib/contracts';
import { refTarget } from '@/features/fields/targets';

/** A dropdown chip in the filter row. It reads and writes one condition on `path` in the existing filter model. */
export type QuickFilter = {
  path: string;
  label: string;
  /** options: pick values of a select; member: pick workspace members; toggle: on = field is true; generic: the full condition editor. */
  kind: 'options' | 'member' | 'toggle' | 'generic';
  icon?: 'calendar' | 'clock';
  options?: FieldMetadata['options'];
};

const SELECT_PREFERENCE = ['status', 'stage', 'source', 'type', 'priority', 'lifecycleStage'];

/**
 * Chips for the filter row. Only fields the object really has get a chip, so a design chip with no field behind it
 * (State / LGA, Language, WhatsApp consent, DND) simply does not appear until the data model grows it.
 */
export function quickFiltersFor(object: string, fields: FieldMetadata[]): QuickFilter[] {
  const active = fields.filter((f) => f.isActive);
  const by = (api: string) => active.find((f) => f.apiName === api);
  const out: QuickFilter[] = [];
  if (object === 'opportunity') {
    const close = by('closeDate');
    const value = by('amount');
    const stale = by('isRotting');
    if (close) out.push({ path: close.apiName, label: close.label, kind: 'generic', icon: 'calendar' });
    if (value) out.push({ path: `${value.apiName}.amountMinor`, label: 'Value', kind: 'generic' });
    if (stale) out.push({ path: stale.apiName, label: 'Stale only', kind: 'toggle', icon: 'clock' });
    return out;
  }
  const owner = active.find((f) => f.type === 'RELATION' && refTarget(f)?.kind === 'member');
  if (owner) out.push({ path: owner.apiName, label: owner.label, kind: 'member' });
  const selects = SELECT_PREFERENCE.map(by).filter((f): f is FieldMetadata => !!f && f.type === 'SELECT');
  for (const f of selects.slice(0, 3)) out.push({ path: f.apiName, label: f.label, kind: 'options', options: f.options });
  return out;
}
