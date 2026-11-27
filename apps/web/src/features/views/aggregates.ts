import type { FieldType } from '@/lib/contracts';

export const AGGREGATE_LABELS: Record<string, string> = {
  count: 'Count', countUnique: 'Count unique', countEmpty: 'Count empty', countNotEmpty: 'Count not empty', percentEmpty: '% empty',
  percentNotEmpty: '% not empty', countTrue: 'Count true', countFalse: 'Count false', sum: 'Sum', avg: 'Average', min: 'Min', max: 'Max',
};

const NUMERIC = new Set<FieldType>(['NUMBER', 'NUMERIC', 'CURRENCY', 'RATING']);

/** Footer operations offered per field type (the server supports all of them; see /charts/data). */
export function aggregateOpsFor(type: FieldType): string[] {
  const common = ['count', 'countUnique', 'countEmpty', 'countNotEmpty', 'percentEmpty', 'percentNotEmpty'];
  if (NUMERIC.has(type)) return [...common, 'sum', 'avg', 'min', 'max'];
  if (type === 'BOOLEAN') return [...common, 'countTrue', 'countFalse'];
  if (type === 'DATE' || type === 'DATE_TIME') return [...common, 'min', 'max'];
  return common;
}

/** Display value of an aggregate: money is returned in minor units, percentages as 0-100. */
export function formatAggregate(op: string, type: FieldType, value: number | null, fmt: { number: (n: number, o?: { maximumFractionDigits?: number }) => string; money: (m: { amountMinor: string; currencyCode: string }) => string; currency: string }): string {
  if (value === null) return '–';
  if (op.startsWith('percent')) return `${fmt.number(value, { maximumFractionDigits: 1 })}%`;
  if (type === 'CURRENCY' && !['count', 'countUnique', 'countEmpty', 'countNotEmpty', 'countTrue', 'countFalse'].includes(op)) {
    return fmt.money({ amountMinor: String(Math.round(value)), currencyCode: fmt.currency });
  }
  return fmt.number(value, { maximumFractionDigits: 2 });
}
