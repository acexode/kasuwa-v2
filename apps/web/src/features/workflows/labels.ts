type T = { has: (k: string) => boolean } & ((k: string) => string);

/** Label for a step/trigger type; third-party `ext.*` types fall back to the raw name. */
export function typeLabel(t: unknown, type: string): string {
  const tt = t as T;
  const key = `types.${type.replace('.', '_')}`;
  return tt.has(key) ? tt(key) : type;
}
