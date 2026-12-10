'use client';

import { useTranslations } from 'next-intl';
import { Input, Select } from '@kasuwa/ui';
import { useNgLgas, useNgStates } from './use-ng-locations';

/**
 * State and local government area for a Nigerian address. Falls back to free text when the list cannot be loaded
 * or has no entries for the chosen state, so an address can always be saved.
 */
export function NgLocationPicker({ label, state, lga, onChange }: { label: string; state: string; lga: string; onChange: (next: { state: string; lga: string }) => void }) {
  const t = useTranslations('w24d.ngLocations');
  const states = useNgStates();
  const lgas = useNgLgas(state);
  const stateOptions = (states.data ?? []).map((s) => ({ value: s, label: s }));
  // Keep a saved value that is not in the list (older records) selectable.
  if (state && states.data && !states.data.includes(state)) stateOptions.unshift({ value: state, label: state });

  return (
    <>
      {states.error || (states.data && !states.data.length) ? (
        <Input aria-label={`${label}: ${t('state')}`} placeholder={t('state')} className="h-7" value={state} onChange={(e) => onChange({ state: e.target.value, lga })} />
      ) : (
        <Select aria-label={`${label}: ${t('state')}`} placeholder={t('state')} className="h-7 min-h-7 text-[13px]" value={state || undefined} options={stateOptions} onValueChange={(s) => onChange({ state: s, lga: s === state ? lga : '' })} />
      )}
      {!state || (lgas.data && !lgas.data.length) || lgas.error ? (
        <Input aria-label={`${label}: ${t('lga')}`} placeholder={t('lga')} className="h-7" value={lga} onChange={(e) => onChange({ state, lga: e.target.value })} />
      ) : (
        <Select aria-label={`${label}: ${t('lga')}`} placeholder={t('lga')} className="h-7 min-h-7 text-[13px]" value={lga || undefined} options={(lgas.data ?? []).map((l) => ({ value: l, label: l }))} onValueChange={(l) => onChange({ state, lga: l })} />
      )}
    </>
  );
}
