import { z } from 'zod';
import { FILTER_OPS, MAX_FILTER_DEPTH, RELATIVE_UNITS, type Filter } from './types';

const OpSchema = z.enum(FILTER_OPS);

export const RelativeValueSchema = z.object({
  direction: z.enum(['past', 'next', 'this']),
  unit: z.enum(RELATIVE_UNITS),
  amount: z.number().int().min(1).max(10000).optional(),
});

const ConditionSchema = z
  .record(z.string(), z.unknown())
  .superRefine((cond, ctx) => {
    for (const [op, value] of Object.entries(cond)) {
      if (!OpSchema.safeParse(op).success) {
        ctx.addIssue({ code: 'custom', message: `Unknown operator "${op}"` });
        continue;
      }
      if ((op === 'in' || op === 'nin') && !Array.isArray(value)) ctx.addIssue({ code: 'custom', message: `"${op}" expects an array` });
      if (op === 'between' && !(Array.isArray(value) && value.length === 2)) ctx.addIssue({ code: 'custom', message: '"between" expects [from, to]' });
      if ((op === 'isEmpty' || op === 'isNotEmpty') && value !== true && value !== undefined) ctx.addIssue({ code: 'custom', message: `"${op}" expects true` });
      if (op === 'relative' && !RelativeValueSchema.safeParse(value).success) ctx.addIssue({ code: 'custom', message: '"relative" expects { direction, unit, amount? }' });
    }
  });

/** Structural validation only; field paths are validated against metadata by the consumer. */
export function validateFilterShape(input: unknown, depth = 0, path = ''): { path: string; message: string }[] {
  const errors: { path: string; message: string }[] = [];
  if (depth > MAX_FILTER_DEPTH) return [{ path, message: 'Filter is nested too deeply' }];
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return [{ path, message: 'Filter must be an object' }];
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const here = path ? `${path}.${key}` : key;
    if (key === 'and' || key === 'or') {
      if (!Array.isArray(value)) errors.push({ path: here, message: `"${key}" expects an array of filters` });
      else value.forEach((f, i) => errors.push(...validateFilterShape(f, depth + 1, `${here}[${i}]`)));
    } else if (key === 'not') {
      errors.push(...validateFilterShape(value, depth + 1, here));
    } else {
      const r = ConditionSchema.safeParse(value);
      if (!r.success) r.error.issues.forEach((i) => errors.push({ path: here, message: i.message }));
    }
  }
  return errors;
}

export const FilterSchema: z.ZodType<Filter> = z.custom<Filter>((v) => validateFilterShape(v).length === 0, {
  message: 'Invalid filter',
});
