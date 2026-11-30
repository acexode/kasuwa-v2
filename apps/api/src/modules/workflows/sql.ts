import { sql, type SQL } from 'drizzle-orm';

/** drizzle spreads a JS array into a record `($1,$2)`; build a real `text[]` instead. */
export const textArray = (items: string[]): SQL => sql`array[${sql.join(items.map((i) => sql`${i}`), sql`, `)}]::text[]`;
