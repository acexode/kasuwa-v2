import { ExprError, type EvalContext, type ExprNode, type ExprType } from './types';
import type { DateUnit } from './typecheck';

/** Runtime values: number | string | boolean | Date | null | { amountMinor, currencyCode }. */
export type ExprValue = number | string | boolean | Date | null | { amountMinor: string; currencyCode: string };

const DAY = 86_400_000;

const isBlank = (v: unknown) => v === null || v === undefined || v === '';

function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function toDate(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

const midnight = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

function roundHalfAway(x: number, digits: number): number {
  const sign = x < 0 ? -1 : 1;
  const abs = Math.abs(x);
  const s = String(abs);
  if (s.includes('e')) {
    const f = 10 ** digits;
    return (sign * Math.round(abs * f)) / f;
  }
  const shifted = Math.round(Number(`${s}e${digits}`));
  return sign * Number(`${shifted}e${-digits}`);
}

function addMonths(d: Date, months: number): Date {
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + months;
  const y = Math.floor(total / 12);
  const m = ((total % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const out = new Date(d.getTime());
  out.setUTCFullYear(y, m, Math.min(d.getUTCDate(), lastDay));
  return out;
}

const UNIT_MS: Partial<Record<DateUnit, number>> = {
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: DAY,
  week: 7 * DAY,
};

export function dateAdd(d: Date, n: number, unit: DateUnit): Date {
  const k = Math.trunc(n);
  switch (unit) {
    case 'month': return addMonths(d, k);
    case 'quarter': return addMonths(d, 3 * k);
    case 'year': return addMonths(d, 12 * k);
    default: return new Date(d.getTime() + k * UNIT_MS[unit]!);
  }
}

export function dateDiff(a: Date, b: Date, unit: DateUnit): number {
  const months = (a.getUTCFullYear() - b.getUTCFullYear()) * 12 + a.getUTCMonth() - b.getUTCMonth();
  switch (unit) {
    case 'month': return months;
    case 'quarter': return Math.trunc(months / 3);
    case 'year': return a.getUTCFullYear() - b.getUTCFullYear();
    default: return Math.trunc((a.getTime() - b.getTime()) / UNIT_MS[unit]!);
  }
}

export function dateTrunc(d: Date, unit: DateUnit): Date {
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth();
  switch (unit) {
    case 'year': return new Date(Date.UTC(y, 0, 1));
    case 'quarter': return new Date(Date.UTC(y, mo - (mo % 3), 1));
    case 'month': return new Date(Date.UTC(y, mo, 1));
    case 'week': {
      const m = midnight(d);
      return new Date(m.getTime() - ((m.getUTCDay() + 6) % 7) * DAY); // Monday
    }
    case 'day': return midnight(d);
    case 'hour': return new Date(Math.floor(d.getTime() / 3_600_000) * 3_600_000);
    case 'minute': return new Date(Math.floor(d.getTime() / 60_000) * 60_000);
    default: return new Date(Math.floor(d.getTime() / 1000) * 1000);
  }
}

function isoWeek(d: Date): number {
  const t = midnight(d);
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const yStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  return Math.ceil(((t.getTime() - yStart) / DAY + 1) / 7);
}

export function datePart(d: Date, unit: string): number {
  switch (unit) {
    case 'year': return d.getUTCFullYear();
    case 'quarter': return Math.floor(d.getUTCMonth() / 3) + 1;
    case 'month': return d.getUTCMonth() + 1;
    case 'week': return isoWeek(d);
    case 'day': return d.getUTCDate();
    case 'dow': return d.getUTCDay() || 7;
    case 'doy': return Math.round((midnight(d).getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY) + 1;
    case 'hour': return d.getUTCHours();
    case 'minute': return d.getUTCMinutes();
    default: return d.getUTCSeconds();
  }
}

/** Weekdays d with from <= d < to (dates truncated to midnight UTC). */
export function businessDays(from: Date, to: Date): number {
  const a = midnight(from).getTime();
  const b = midnight(to).getTime();
  if (b <= a) return 0;
  const total = Math.round((b - a) / DAY);
  const startDow = (midnight(from).getUTCDay() + 6) % 7; // Mon=0
  const full = Math.floor(total / 7);
  let count = full * 5;
  for (let i = 0; i < total % 7; i++) if ((startDow + i) % 7 < 5) count++;
  return count;
}

function compare(a: unknown, b: unknown): number | null {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  if (a instanceof Date || b instanceof Date) {
    const x = toDate(a);
    const y = toDate(b);
    if (!x || !y) return null;
    return Math.sign(x.getTime() - y.getTime());
  }
  if (typeof a === 'number' || typeof b === 'number') {
    const x = toNum(a);
    const y = toNum(b);
    if (x === null || y === null) return null;
    return Math.sign(x - y);
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b ? 0 : a ? 1 : -1;
  const x = String(a);
  const y = String(b);
  return x === y ? 0 : x < y ? -1 : 1;
}

function textOf(v: unknown, t: ExprType | undefined): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) {
    const iso = v.toISOString();
    return t === 'date' ? iso.slice(0, 10) : `${iso.slice(0, 19)}Z`;
  }
  return String(v);
}

function concatText(v: unknown, t?: ExprType): string {
  return textOf(v, t) ?? '';
}

export function evaluate(node: ExprNode, ctx: EvalContext): ExprValue {
  const now = ctx.now ?? new Date();
  const ev = (n: ExprNode): ExprValue => evaluate(n, ctx);
  const typeOf = (n: ExprNode) => ctx.typeOf?.(n);

  switch (node.k) {
    case 'num': return node.v;
    case 'str': return node.v;
    case 'bool': return node.v;
    case 'null': return null;
    case 'field': {
      const v = ctx.get(node.path);
      return (v === undefined ? null : v) as ExprValue;
    }
    case 'unary': {
      const v = ev(node.arg);
      if (v === null) return null;
      if (node.op === '!') return !v;
      const n = toNum(v);
      return n === null ? null : n === 0 ? 0 : -n;
    }
    case 'binary': {
      if (node.op === '&&' || node.op === '||') {
        const l = ev(node.l);
        if (node.op === '&&') {
          if (l === false) return false;
          const r = ev(node.r);
          if (r === false) return false;
          return l === null || r === null ? null : true;
        }
        if (l === true) return true;
        const r = ev(node.r);
        if (r === true) return true;
        return l === null || r === null ? null : false;
      }
      const l = ev(node.l);
      const r = ev(node.r);
      if (node.op === '&') return concatText(l, typeOf(node.l)) + concatText(r, typeOf(node.r));
      if (node.op === '=' || node.op === '!=' || node.op === '<' || node.op === '<=' || node.op === '>' || node.op === '>=') {
        const c = compare(l, r);
        if (c === null) return null;
        switch (node.op) {
          case '=': return c === 0;
          case '!=': return c !== 0;
          case '<': return c < 0;
          case '<=': return c <= 0;
          case '>': return c > 0;
          default: return c >= 0;
        }
      }
      const x = toNum(l);
      const y = toNum(r);
      if (x === null || y === null) return null;
      switch (node.op) {
        case '+': return x + y;
        case '-': return x - y;
        case '*': return x * y;
        case '/': return y === 0 ? null : x / y;
        default: return y === 0 ? null : x % y;
      }
    }
    case 'call': return call(node, ctx, now);
  }
}

function call(node: Extract<ExprNode, { k: 'call' }>, ctx: EvalContext, now: Date): ExprValue {
  const a = node.args;
  const ev = (n: ExprNode): ExprValue => evaluate(n, ctx);
  const typeOf = (n: ExprNode) => ctx.typeOf?.(n);
  const unit = (i: number) => (a[i] as { v: string }).v.toLowerCase();
  const nums = () => a.map((x) => toNum(ev(x)));
  const dateArg = (i: number) => toDate(ev(a[i]!));

  switch (node.name) {
    case 'IF': return ev(a[0]!) === true ? ev(a[1]!) : ev(a[2]!);
    case 'CASE': {
      const subject = ev(a[0]!);
      for (let i = 1; i < a.length - 1; i += 2) if (compare(subject, ev(a[i]!)) === 0) return ev(a[i + 1]!);
      return ev(a[a.length - 1]!);
    }
    case 'AND': {
      let unknown = false;
      for (const x of a) {
        const v = ev(x);
        if (v === false) return false;
        if (v === null) unknown = true;
      }
      return unknown ? null : true;
    }
    case 'OR': {
      let unknown = false;
      for (const x of a) {
        const v = ev(x);
        if (v === true) return true;
        if (v === null) unknown = true;
      }
      return unknown ? null : false;
    }
    case 'NOT': {
      const v = ev(a[0]!);
      return v === null ? null : !v;
    }
    case 'ISBLANK': return isBlank(ev(a[0]!));
    case 'COALESCE': {
      for (const x of a) {
        const v = ev(x);
        if (!isBlank(v)) return v;
      }
      return null;
    }
    case 'CONCAT': return a.map((x) => concatText(ev(x), typeOf(x))).join('');
    case 'UPPER': { const v = ev(a[0]!); return v === null ? null : String(v).toUpperCase(); }
    case 'LOWER': { const v = ev(a[0]!); return v === null ? null : String(v).toLowerCase(); }
    case 'LEN': { const v = ev(a[0]!); return v === null ? null : [...String(v)].length; }
    case 'LEFT':
    case 'RIGHT': {
      const v = ev(a[0]!);
      const n = toNum(ev(a[1]!));
      if (v === null || n === null) return null;
      const chars = [...String(v)];
      const k = Math.max(Math.trunc(n), 0);
      return (node.name === 'LEFT' ? chars.slice(0, k) : chars.slice(Math.max(chars.length - k, 0))).join('');
    }
    case 'CONTAINS': {
      const x = ev(a[0]!);
      const y = ev(a[1]!);
      if (x === null || y === null) return null;
      return String(x).includes(String(y));
    }
    case 'TEXT': return textOf(ev(a[0]!), typeOf(a[0]!));
    case 'VALUE': {
      const v = ev(a[0]!);
      if (v === null) return null;
      const s = String(v);
      return /^\s*-?\d+(\.\d+)?\s*$/.test(s) ? Number(s) : null;
    }
    case 'ROUND': {
      const [x, d] = nums();
      if (x === null || x === undefined) return null;
      return roundHalfAway(x, a.length > 1 ? Math.trunc(d ?? 0) : 0);
    }
    case 'CEIL': { const [x] = nums(); return x === null || x === undefined ? null : Math.ceil(x); }
    case 'FLOOR': { const [x] = nums(); return x === null || x === undefined ? null : Math.floor(x); }
    case 'ABS': { const [x] = nums(); return x === null || x === undefined ? null : Math.abs(x); }
    case 'MIN':
    case 'MAX': {
      const xs = nums().filter((x): x is number => x !== null);
      if (!xs.length) return null;
      return node.name === 'MIN' ? Math.min(...xs) : Math.max(...xs);
    }
    case 'TODAY': return midnight(now);
    case 'NOW': return now;
    case 'DATEADD': {
      const d = dateArg(0);
      const n = toNum(ev(a[1]!));
      if (!d || n === null) return null;
      const out = dateAdd(d, n, unit(2) as DateUnit);
      return typeOf(a[0]!) === 'date' ? midnight(out) : out;
    }
    case 'DATEDIFF': {
      const x = dateArg(0);
      const y = dateArg(1);
      if (!x || !y) return null;
      return dateDiff(x, y, unit(2) as DateUnit);
    }
    case 'DATETRUNC': {
      const d = dateArg(0);
      return d ? dateTrunc(d, unit(1) as DateUnit) : null;
    }
    case 'DATEPART': {
      const d = dateArg(0);
      return d ? datePart(d, unit(1)) : null;
    }
    case 'BUSINESSDAYS': {
      const x = dateArg(0);
      const y = dateArg(1);
      return x && y ? businessDays(x, y) : null;
    }
    case 'CURRENCYCONVERT': {
      if (!ctx.fx) throw new ExprError('CURRENCYCONVERT requires FX rates', node.pos);
      const first = ev(a[0]!);
      if (first === null) return null;
      let amount: number | null;
      let from: unknown;
      let to: unknown;
      let on: Date | null;
      if (typeof first === 'object' && !(first instanceof Date)) {
        amount = Number(first.amountMinor) / 100;
        from = first.currencyCode;
        to = ev(a[1]!);
        on = a[2] ? dateArg(2) : null;
      } else {
        amount = toNum(first);
        from = ev(a[1]!);
        to = ev(a[2]!);
        on = a[3] ? dateArg(3) : null;
      }
      if (amount === null || !from || !to) return null;
      return ctx.fx(amount, String(from), String(to), on ?? midnight(now));
    }
    case 'PRIOR': {
      const f = a[0] as Extract<ExprNode, { k: 'field' }>;
      const v = ctx.prior ? ctx.prior(f.path) : null;
      return (v === undefined ? null : v) as ExprValue;
    }
    default: throw new ExprError(`Unknown function ${node.name}`, node.pos);
  }
}

/** Convenience: parse-free evaluation helper that builds `typeOf` from a typecheck result. */
export function typeOfFrom(types: Map<ExprNode, ExprType>): (n: ExprNode) => ExprType | undefined {
  return (n) => types.get(n);
}
