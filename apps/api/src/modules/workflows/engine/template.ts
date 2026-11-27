const TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g;

function lookup(scope: unknown, path: string): unknown {
  let cur: unknown = scope;
  for (const raw of path.split('.')) {
    if (cur == null) return undefined;
    const m = /^(\w+)\[(\d+)\]$/.exec(raw);
    if (m) {
      cur = (cur as Record<string, unknown>)[m[1]!];
      cur = Array.isArray(cur) ? cur[Number(m[2])] : undefined;
    } else {
      cur = (cur as Record<string, unknown>)[raw];
    }
  }
  return cur;
}

/**
 * Resolves `{{trigger.record.name}}` / `{{steps.s1.output.id}}` in strings, recursively.
 * A string that is exactly one token keeps the value's type (numbers, objects, arrays).
 */
export function resolveTemplates<T>(value: T, scope: unknown): T {
  if (typeof value === 'string') {
    const whole = /^\{\{\s*([^{}]+?)\s*\}\}$/.exec(value);
    if (whole) return lookup(scope, whole[1]!) as T;
    return value.replace(TOKEN, (_m, p: string) => {
      const v = lookup(scope, p);
      if (v == null) return '';
      return typeof v === 'object' ? JSON.stringify(v) : String(v);
    }) as T;
  }
  if (Array.isArray(value)) return value.map((v) => resolveTemplates(v, scope)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = resolveTemplates(v, scope);
    return out as T;
  }
  return value;
}
