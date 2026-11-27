import { z } from 'zod';

/**
 * Builds a PATCH schema from a create schema. zod's `.partial()` keeps `.default()` values, so an omitted field would be
 * silently reset to its default; here every field is optional with no default.
 */
export function patchSchema<S extends z.ZodObject<z.ZodRawShape>>(schema: S): z.ZodObject<{ [K in keyof S['shape']]: z.ZodOptional<z.ZodType> }> {
  const shape: Record<string, z.ZodType> = {};
  for (const [k, v] of Object.entries(schema.shape)) shape[k] = ((v instanceof z.ZodDefault ? v.removeDefault() : v) as unknown as z.ZodType).optional();
  return z.object(shape) as never;
}
