import type { Filter, RelativeUnit, RelativeValue } from './types';

/** Reads `a.b.c` from a plain object. */
export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function startOfUnit(d: Date, unit: RelativeUnit): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  switch (unit) {
    case 'day':
      return x;
    case 'week': {
      const dow = (x.getUTCDay() + 6) % 7; // Monday start
      x.setUTCDate(x.getUTCDate() - dow);
      return x;
    }
    case 'month':
      return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
    case 'quarter':
      return new Date(Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / 3) * 3, 1));
    case 'year':
      return new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  }
}

function addUnits(d: Date, unit: RelativeUnit, n: number): Date {
  const x = new Date(d);
  switch (unit) {
    case 'day': x.setUTCDate(x.getUTCDate() + n); break;
    case 'week': x.setUTCDate(x.getUTCDate() + 7 * n); break;
    case 'month': x.setUTCMonth(x.getUTCMonth() + n); break;
    case 'quarter': x.setUTCMonth(x.getUTCMonth() + 3 * n); break;
    case 'year': x.setUTCFullYear(x.getUTCFullYear() + n); break;
  }
  return x;
}

/** Half-open `[from, to)` UTC range for a relative-date value. Shared by the evaluator and the SQL compiler. */
export function relativeRange(v: RelativeValue, now: Date = new Date()): { from: Date; to: Date } {
  const amount = v.amount ?? 1;
  if (v.direction === 'this') {
    const from = startOfUnit(now, v.unit);
    return { from, to: addUnits(from, v.unit, 1) };
  }
  if (v.direction === 'past') return { from: addUnits(startOfUnit(now, 'day'), v.unit, -amount), to: addUnits(startOfUnit(now, 'day'), 'day', 1) };
  return { from: startOfUnit(now, 'day'), to: addUnits(startOfUnit(now, 'day'), v.unit, amount + 0) };
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}.*)?$/;
const NUM_RE = /^-?\d+(\.\d+)?$/;

/** Total-order comparison for numbers, numeric strings and ISO dates; returns NaN when incomparable. */
export function compareValues(a: unknown, b: unknown): number {
  if (typeof a === 'number' || typeof b === 'number' || (typeof a === 'string' && typeof b === 'string' && NUM_RE.test(a) && NUM_RE.test(b))) {
    const x = Number(a);
    const y = Number(b);
    return Number.isNaN(x) || Number.isNaN(y) ? NaN : x === y ? 0 : x < y ? -1 : 1;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    if (ISO_RE.test(a) && ISO_RE.test(b)) {
      const x = Date.parse(a);
      const y = Date.parse(b);
      if (!Number.isNaN(x) && !Number.isNaN(y)) return x === y ? 0 : x < y ? -1 : 1;
    }
    return a === b ? 0 : a < b ? -1 : 1;
  }
  if (a instanceof Date || b instanceof Date) {
    const x = new Date(a as string).getTime();
    const y = new Date(b as string).getTime();
    return x === y ? 0 : x < y ? -1 : 1;
  }
  return NaN;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const c = compareValues(a, b);
  if (c === 0) return true;
  if (typeof a === 'object' && typeof b === 'object' && a && b) return JSON.stringify(a) === JSON.stringify(b);
  return false;
}

function isEmptyValue(v: unknown): boolean {
  if (v === null || v === undefined || v === '') return true;
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v);
}

function evalOp(actual: unknown, op: string, expected: unknown, now: Date): boolean {
  switch (op) {
    case 'eq':
      return expected === null ? isEmptyValue(actual) : deepEqual(actual, expected);
    case 'neq':
      return expected === null ? !isEmptyValue(actual) : !deepEqual(actual, expected);
    case 'gt': return compareValues(actual, expected) > 0;
    case 'gte': return compareValues(actual, expected) >= 0;
    case 'lt': return compareValues(actual, expected) < 0;
    case 'lte': return compareValues(actual, expected) <= 0;
    case 'in':
      return (expected as unknown[]).some((e) => (Array.isArray(actual) ? actual.some((x) => deepEqual(x, e)) : deepEqual(actual, e)));
    case 'nin':
      return !evalOp(actual, 'in', expected, now);
    case 'contains':
      return Array.isArray(actual) ? actual.some((x) => deepEqual(x, expected)) : text(actual).toLowerCase().includes(text(expected).toLowerCase());
    case 'notContains':
      return !evalOp(actual, 'contains', expected, now);
    case 'startsWith':
      return text(actual).toLowerCase().startsWith(text(expected).toLowerCase());
    case 'isEmpty': return isEmptyValue(actual);
    case 'isNotEmpty': return !isEmptyValue(actual);
    case 'between': {
      const [lo, hi] = expected as [unknown, unknown];
      return compareValues(actual, lo) >= 0 && compareValues(actual, hi) <= 0;
    }
    case 'relative': {
      const { from, to } = relativeRange(expected as RelativeValue, now);
      const t = typeof actual === 'string' || actual instanceof Date ? new Date(actual).getTime() : NaN;
      return t >= from.getTime() && t < to.getTime();
    }
    default:
      throw new Error(`Unknown filter operator "${op}"`);
  }
}

/** Evaluates a filter against a plain object (field paths resolved with dots). Matches the SQL semantics of the records API. */
export function evaluateFilter(filter: Filter | undefined, record: unknown, now: Date = new Date()): boolean {
  if (!filter) return true;
  for (const [key, value] of Object.entries(filter)) {
    if (value === undefined) continue;
    if (key === 'and') {
      if (!(value as Filter[]).every((f) => evaluateFilter(f, record, now))) return false;
    } else if (key === 'or') {
      const list = value as Filter[];
      if (list.length && !list.some((f) => evaluateFilter(f, record, now))) return false;
    } else if (key === 'not') {
      if (evaluateFilter(value as Filter, record, now)) return false;
    } else {
      const actual = getPath(record, key);
      for (const [op, expected] of Object.entries(value as Record<string, unknown>)) {
        if (!evalOp(actual, op, expected, now)) return false;
      }
    }
  }
  return true;
}
