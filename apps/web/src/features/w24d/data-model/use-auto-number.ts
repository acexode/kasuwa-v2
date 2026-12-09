import { useSampleMutation, useSampleQuery } from '../sample';
import { SAMPLE_AUTO_NUMBERS } from './auto-number.fixtures';

export type AutoNumberSettings = { prefix: string; padding: number; start: number };
/** Mirrors the field returned by POST /metadata/objects/:objectId/auto-number-fields (TEXT, unique, read-only, settings.autoNumber). */
export type AutoNumberField = { id: string; apiName: string; label: string; settings: { autoNumber: AutoNumberSettings; readOnly: true } };
export type AutoNumberInput = { apiName: string; label: string } & AutoNumberSettings;

/** "JOB-" + 5 + 1 -> JOB-00001: the value the first record gets. */
export const autoNumberExample = (s: AutoNumberSettings, offset = 0) => `${s.prefix}${String(s.start + offset).padStart(s.padding, '0')}`;

export function useAutoNumberFields(objectId: string) {
  return useSampleQuery<AutoNumberField[]>(['auto-number', objectId], () => ({ populated: SAMPLE_AUTO_NUMBERS, empty: [] }));
}

export function useCreateAutoNumber(objectId: string) {
  return useSampleMutation<AutoNumberField[], AutoNumberInput, AutoNumberField>(['auto-number', objectId], (current, input) => {
    const field: AutoNumberField = { id: `f-${input.apiName}`, apiName: input.apiName, label: input.label, settings: { autoNumber: { prefix: input.prefix, padding: input.padding, start: input.start }, readOnly: true } };
    return { next: [...(current ?? []), field], result: field };
  });
}
