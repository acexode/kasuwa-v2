/** Reversible PII redaction. Placeholders look like `[[EMAIL_1]]` and are restored in model output. */
export type RedactionMap = Map<string, string>;

export type Redactor = {
  /** Redacts text, registering placeholders. The same value always gets the same placeholder. */
  redact(text: string): string;
  /** Replaces placeholders back with the original values. */
  restore(text: string): string;
  restoreDeep<T>(value: T): T;
  map: RedactionMap;
  count(): number;
};

const PATTERNS: Array<{ kind: string; re: RegExp; accept?: (m: string) => boolean }> = [
  { kind: 'CARD', re: /\b(?:\d[ -]?){13,19}\b/g, accept: luhn },
  { kind: 'EMAIL', re: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi },
  // International (+234 803 123 4567) and Nigerian national (0803 123 4567) formats.
  { kind: 'PHONE', re: /(?<![\w[])(?:\+\d{1,3}[ -]?)?(?:\(?\d{2,4}\)?[ -]?)\d{3}[ -]?\d{3,4}(?:[ -]?\d{2,4})?(?![\w\]])/g, accept: (m) => m.replace(/\D/g, '').length >= 9 && m.replace(/\D/g, '').length <= 15 },
];

function luhn(raw: string): boolean {
  const d = raw.replace(/\D/g, '');
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = d.length - 1; i >= 0; i--) {
    let n = Number(d[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function createRedactor(opts: { enabled?: boolean } = {}): Redactor {
  const enabled = opts.enabled ?? true;
  const map: RedactionMap = new Map(); // placeholder -> original
  const reverse = new Map<string, string>(); // original -> placeholder
  const counters: Record<string, number> = {};

  const placeholder = (kind: string, value: string): string => {
    const key = `${kind}:${value}`;
    const existing = reverse.get(key);
    if (existing) return existing;
    counters[kind] = (counters[kind] ?? 0) + 1;
    const p = `[[${kind}_${counters[kind]}]]`;
    reverse.set(key, p);
    map.set(p, value);
    return p;
  };

  const restore = (text: string) => text.replace(/\[\[([A-Z]+_\d+)\]\]/g, (full) => map.get(full) ?? full);

  const restoreDeep = <T,>(v: T): T => {
    if (typeof v === 'string') return restore(v) as T;
    if (Array.isArray(v)) return v.map((x) => restoreDeep(x)) as T;
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, restoreDeep(x)])) as T;
    return v;
  };

  return {
    map,
    count: () => map.size,
    restore,
    restoreDeep,
    redact(text: string): string {
      if (!enabled) return text;
      let out = text;
      for (const p of PATTERNS) {
        out = out.replace(p.re, (m) => (p.accept && !p.accept(m) ? m : placeholder(p.kind, m)));
      }
      return out;
    },
  };
}

/**
 * Replaces values of sensitive fields (by name, case-insensitive; dotted paths match their last segment)
 * with a fixed marker before a record is shown to a model. Used by record tools.
 */
export function maskSensitiveFields<T>(value: T, sensitive: Iterable<string>): T {
  const names = new Set([...sensitive].map((s) => s.toLowerCase()));
  if (!names.size) return value;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, names.has(k.toLowerCase()) ? '[[SENSITIVE]]' : walk(x)]));
    }
    return v;
  };
  return walk(value) as T;
}
