import { useQueryClient } from '@tanstack/react-query';
import { ApiError, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

export type AdminOption = { value: string; label: string; color?: string; position?: number };
export type AdminField = {
  id: string; apiName: string; label: string; type: string; isActive: boolean; isCustom: boolean; isSystem?: boolean; isNullable?: boolean;
  description?: string | null; options?: AdminOption[] | null; relation?: { targetObject?: string } | null; settings: Record<string, unknown>;
};
export type AdminObject = {
  id: string; apiName: string; labelSingular: string; labelPlural: string; isCustom: boolean; isActive: boolean;
  duplicateCriteria?: string[][]; labelIdentifierField?: string | null;
  fields: AdminField[];
};

export const useInvalidate = () => {
  const qc = useQueryClient();
  return (...parts: string[]) => qc.invalidateQueries({ queryKey: qk(getTenant(), ...parts) });
};

export const errText = (e: unknown) => (e instanceof ApiError ? (e.detail ?? e.title) : undefined);

/** Stored value for a new select option: UPPER_SNAKE of the label, unique among `taken`. */
export function toOptionValue(label: string, taken: string[]): string {
  const base = label.trim().normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'OPTION';
  let value = base;
  for (let n = 2; taken.includes(value); n++) value = `${base}_${n}`;
  return value;
}

/** One option per non-empty line. */
export function optionsFromLines(text: string): AdminOption[] {
  const out: AdminOption[] = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    out.push({ value: toOptionValue(line, out.map((o) => o.value)), label: line });
  }
  return out;
}

/** Moves one item by `delta` and returns the new order of values (unchanged when out of range). */
export function reorderValues(values: string[], value: string, delta: -1 | 1): string[] {
  const i = values.indexOf(value);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= values.length) return values;
  const next = [...values];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/** Fields of `child` that point at `parent` (candidates for a rollup's relation). */
export function relationsTo(child: AdminObject, parentApiName: string): AdminField[] {
  return child.fields.filter((f) => f.isActive && f.type === 'RELATION' && f.relation?.targetObject === parentApiName);
}

export const ROLLUP_OPS = ['count', 'sum', 'avg', 'min', 'max'] as const;
export const NUMERIC_TYPES = new Set(['NUMBER', 'NUMERIC', 'CURRENCY', 'RATING']);
