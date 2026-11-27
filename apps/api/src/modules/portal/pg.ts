/** Postgres array literal for a bound text parameter: pass as `${pgArray(xs)}::uuid[]` (drizzle does not expand JS arrays). */
export function pgArray(values: readonly string[]): string {
  const quote = (v: string): string => `"${v.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
  return `{${values.map(quote).join(',')}}`;
}
