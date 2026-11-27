/** A Postgres array literal for a bound parameter: `any(${pgArray(ids)}::uuid[])` (drizzle expands raw JS arrays into a record). */
const quote = (v: string): string => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

export const pgArray = (values: readonly string[]): string => `{${values.map(quote).join(',')}}`;
