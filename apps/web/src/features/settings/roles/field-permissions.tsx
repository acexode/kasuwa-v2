'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Select } from '@kasuwa/ui';
import type { RuleObject } from './rule-builder';

export type FieldPerm = { fieldId: string; canRead: boolean | null; canUpdate: boolean | null };
type Key = 'canRead' | 'canUpdate';

const cycle = (v: boolean | null) => (v === null ? true : v ? false : null);
const glyph = (v: boolean | null) => (v === null ? '·' : v ? '✓' : '✕');

/** Pure update: sets one flag for a field and drops entries that are back to "inherit" on both. */
export function setFieldPerm(list: FieldPerm[], fieldId: string, key: Key, value: boolean | null): FieldPerm[] {
  const current = list.find((p) => p.fieldId === fieldId) ?? { fieldId, canRead: null, canUpdate: null };
  const next = { ...current, [key]: value };
  const rest = list.filter((p) => p.fieldId !== fieldId);
  return next.canRead === null && next.canUpdate === null ? rest : [...rest, next];
}

/**
 * Field-level permissions for one role: pick an object, then click a cell to cycle inherit (·), allow (✓), deny (✕)
 * for read and update.
 */
export function FieldPermissionsEditor({ objects, value, onChange, disabled }: { objects: RuleObject[]; value: FieldPerm[]; onChange: (next: FieldPerm[]) => void; disabled?: boolean }) {
  const t = useTranslations('access.roles');
  const [objectId, setObjectId] = useState(objects[0]?.id ?? '');
  const obj = objects.find((o) => o.id === objectId);
  const get = (fieldId: string): FieldPerm => value.find((p) => p.fieldId === fieldId) ?? { fieldId, canRead: null, canUpdate: null };
  return (
    <div className="flex flex-col gap-3 pt-3">
      <p className="text-sm text-fg-muted">{t('fieldsHelp')}</p>
      <Select className="w-64" aria-label={t('object')} value={objectId} options={objects.map((o) => ({ value: o.id, label: o.labelPlural }))} onValueChange={setObjectId} />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr><th className="text-left">{t('field')}</th><th>{t('actions.canRead')}</th><th>{t('actions.canUpdate')}</th></tr>
          </thead>
          <tbody>
            {(obj?.fields ?? []).map((f) => {
              const p = get(f.id);
              return (
                <tr key={f.id}>
                  <td className="py-1">{f.label}</td>
                  {(['canRead', 'canUpdate'] as const).map((k) => (
                    <td key={k} className="text-center">
                      <button type="button" disabled={disabled} aria-label={`${f.label} ${t(`actions.${k}`)}`} className="h-6 w-8 rounded border border-border"
                        onClick={() => onChange(setFieldPerm(value, f.id, k, cycle(p[k])))}>{glyph(p[k])}</button>
                    </td>
                  ))}
                </tr>
              );
            })}
            {(obj?.fields ?? []).length === 0 && <tr><td colSpan={3} className="py-2 text-fg-muted">{t('noFields')}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
