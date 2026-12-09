import { useSampleQuery } from '../sample';
import { SAMPLE_USAGE } from './option-usage.fixtures';

/** Mirrors GET /metadata/fields/:fieldId/options/:value/usage -> { data: { records: number } }, one call per option value. */
export type OptionUsage = Record<string, number>;

export function useOptionUsage(fieldId: string, values: string[]) {
  return useSampleQuery<OptionUsage>(['option-usage', fieldId, values.join('|')], () => ({
    populated: Object.fromEntries(values.map((v, i) => [v, SAMPLE_USAGE[i % SAMPLE_USAGE.length]!])),
    empty: Object.fromEntries(values.map((v) => [v, 0])),
  }), values.length > 0);
}
