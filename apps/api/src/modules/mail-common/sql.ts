import { sql, type SQL } from 'drizzle-orm';

/** `x in (select ...)` fragment for a JS string list (drizzle does not expand arrays safely). */
export function inList(values: string[]): SQL {
  return sql`(select jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;
}

/** Postgres text[] literal parameter. */
export function pgTextArray(values: string[]): SQL {
  return sql`array(select jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;
}

export const json = (v: unknown): SQL => sql`${JSON.stringify(v)}::jsonb`;
