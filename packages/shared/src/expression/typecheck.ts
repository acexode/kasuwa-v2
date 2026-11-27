import { parseExpression } from './parser';
import { ExprError, type ExprNode, type ExprType, type FieldTypeResolver } from './types';

export const DATE_UNITS = ['second', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year'] as const;
export const DATEPART_UNITS = [...DATE_UNITS, 'dow', 'doy'] as const;
export type DateUnit = (typeof DATE_UNITS)[number];

const isDateish = (t: ExprType) => t === 'date' || t === 'datetime';
const isLoose = (t: ExprType) => t === 'null' || t === 'any';

export function unify(a: ExprType, b: ExprType, pos: number): ExprType {
  if (a === b) return a;
  if (isLoose(a)) return b === 'null' ? a : b;
  if (isLoose(b)) return a;
  if (isDateish(a) && isDateish(b)) return 'datetime';
  throw new ExprError(`Incompatible types ${a} and ${b}`, pos);
}

type Sig = { min: number; max: number; check: (t: ExprType[], a: ExprNode[], pos: number) => ExprType };

function expect(t: ExprType, want: ExprType | ExprType[], what: string, pos: number) {
  const ok = Array.isArray(want) ? want : [want];
  if (isLoose(t) || ok.includes(t)) return;
  throw new ExprError(`${what} must be ${ok.join(' or ')}, got ${t}`, pos);
}

function literalUnit(arg: ExprNode, allowed: readonly string[], fn: string): string {
  if (arg.k !== 'str' || !allowed.includes(arg.v.toLowerCase())) {
    throw new ExprError(`${fn}: unit must be one of ${allowed.join(', ')} (string literal)`, arg.pos);
  }
  return arg.v.toLowerCase();
}

const num = (min: number, max: number): Sig => ({
  min,
  max,
  check: (t, _a, pos) => {
    t.forEach((x, i) => expect(x, 'number', `argument ${i + 1}`, pos));
    return 'number';
  },
});

export const FUNCTIONS: Record<string, Sig> = {
  IF: {
    min: 3,
    max: 3,
    check: (t, _a, pos) => {
      expect(t[0]!, 'boolean', 'IF condition', pos);
      return unify(t[1]!, t[2]!, pos);
    },
  },
  CASE: {
    min: 4,
    max: 99,
    check: (t, _a, pos) => {
      if (t.length % 2 !== 0) throw new ExprError('CASE needs (expr, value, result, ..., default)', pos);
      let res: ExprType = t[t.length - 1]!;
      for (let i = 1; i < t.length - 1; i += 2) {
        unify(t[0]!, t[i]!, pos);
        res = unify(res, t[i + 1]!, pos);
      }
      return res;
    },
  },
  AND: {
    min: 1,
    max: 99,
    check: (t, _a, pos) => (t.forEach((x) => expect(x, 'boolean', 'AND argument', pos)), 'boolean'),
  },
  OR: {
    min: 1,
    max: 99,
    check: (t, _a, pos) => (t.forEach((x) => expect(x, 'boolean', 'OR argument', pos)), 'boolean'),
  },
  NOT: { min: 1, max: 1, check: (t, _a, pos) => (expect(t[0]!, 'boolean', 'NOT argument', pos), 'boolean') },
  ISBLANK: { min: 1, max: 1, check: () => 'boolean' },
  COALESCE: {
    min: 1,
    max: 99,
    check: (t, _a, pos) => t.reduce<ExprType>((acc, x) => unify(acc, x, pos), 'null'),
  },
  CONCAT: { min: 1, max: 99, check: () => 'text' },
  UPPER: { min: 1, max: 1, check: (t, _a, p) => (expect(t[0]!, 'text', 'UPPER argument', p), 'text') },
  LOWER: { min: 1, max: 1, check: (t, _a, p) => (expect(t[0]!, 'text', 'LOWER argument', p), 'text') },
  LEN: { min: 1, max: 1, check: (t, _a, p) => (expect(t[0]!, 'text', 'LEN argument', p), 'number') },
  LEFT: {
    min: 2,
    max: 2,
    check: (t, _a, p) => (expect(t[0]!, 'text', 'LEFT text', p), expect(t[1]!, 'number', 'LEFT count', p), 'text'),
  },
  RIGHT: {
    min: 2,
    max: 2,
    check: (t, _a, p) => (expect(t[0]!, 'text', 'RIGHT text', p), expect(t[1]!, 'number', 'RIGHT count', p), 'text'),
  },
  CONTAINS: {
    min: 2,
    max: 2,
    check: (t, _a, p) => (t.forEach((x) => expect(x, 'text', 'CONTAINS argument', p)), 'boolean'),
  },
  TEXT: { min: 1, max: 1, check: () => 'text' },
  VALUE: { min: 1, max: 1, check: (t, _a, p) => (expect(t[0]!, 'text', 'VALUE argument', p), 'number') },
  ROUND: { ...num(1, 2) },
  CEIL: { ...num(1, 1) },
  FLOOR: { ...num(1, 1) },
  ABS: { ...num(1, 1) },
  MIN: { ...num(1, 99) },
  MAX: { ...num(1, 99) },
  TODAY: { min: 0, max: 0, check: () => 'date' },
  NOW: { min: 0, max: 0, check: () => 'datetime' },
  DATEADD: {
    min: 3,
    max: 3,
    check: (t, a, p) => {
      expect(t[0]!, ['date', 'datetime'], 'DATEADD date', p);
      expect(t[1]!, 'number', 'DATEADD amount', p);
      literalUnit(a[2]!, DATE_UNITS, 'DATEADD');
      return t[0]! === 'any' || t[0]! === 'null' ? 'datetime' : t[0]!;
    },
  },
  DATEDIFF: {
    min: 3,
    max: 3,
    check: (t, a, p) => {
      expect(t[0]!, ['date', 'datetime'], 'DATEDIFF start', p);
      expect(t[1]!, ['date', 'datetime'], 'DATEDIFF end', p);
      literalUnit(a[2]!, DATE_UNITS, 'DATEDIFF');
      return 'number';
    },
  },
  DATETRUNC: {
    min: 2,
    max: 2,
    check: (t, a, p) => {
      expect(t[0]!, ['date', 'datetime'], 'DATETRUNC date', p);
      literalUnit(a[1]!, DATE_UNITS, 'DATETRUNC');
      return t[0]! === 'date' ? 'date' : 'datetime';
    },
  },
  DATEPART: {
    min: 2,
    max: 2,
    check: (t, a, p) => {
      expect(t[0]!, ['date', 'datetime'], 'DATEPART date', p);
      literalUnit(a[1]!, DATEPART_UNITS, 'DATEPART');
      return 'number';
    },
  },
  BUSINESSDAYS: {
    min: 2,
    max: 2,
    check: (t, _a, p) => (t.forEach((x) => expect(x, ['date', 'datetime'], 'BUSINESSDAYS argument', p)), 'number'),
  },
  CURRENCYCONVERT: {
    // (money, to[, date]) or (amount, from, to[, date])
    min: 2,
    max: 4,
    check: (t, _a, p) => {
      if (t[0] === 'money') {
        if (t.length > 3) throw new ExprError('CURRENCYCONVERT(money, to[, date])', p);
        expect(t[1]!, 'text', 'target currency', p);
        if (t[2]) expect(t[2], ['date', 'datetime'], 'rate date', p);
      } else {
        if (t.length < 3) throw new ExprError('CURRENCYCONVERT(amount, from, to[, date])', p);
        expect(t[0]!, 'number', 'amount', p);
        expect(t[1]!, 'text', 'source currency', p);
        expect(t[2]!, 'text', 'target currency', p);
        if (t[3]) expect(t[3], ['date', 'datetime'], 'rate date', p);
      }
      return 'number';
    },
  },
  PRIOR: {
    min: 1,
    max: 1,
    check: (t, a, p) => {
      if (a[0]!.k !== 'field') throw new ExprError('PRIOR expects a field reference', p);
      return t[0]!;
    },
  },
};

export type TypedExpression = { type: ExprType; types: Map<ExprNode, ExprType> };

/** Type-checks `node`; throws ExprError on the first problem. */
export function typecheck(node: ExprNode, resolve: FieldTypeResolver): TypedExpression {
  const types = new Map<ExprNode, ExprType>();
  const go = (n: ExprNode): ExprType => {
    const t = infer(n);
    types.set(n, t);
    return t;
  };
  const infer = (n: ExprNode): ExprType => {
    switch (n.k) {
      case 'num': return 'number';
      case 'str': return 'text';
      case 'bool': return 'boolean';
      case 'null': return 'null';
      case 'field': {
        const t = resolve(n.path);
        if (!t) throw new ExprError(`Unknown field '${n.path.join('.')}'`, n.pos);
        return t;
      }
      case 'unary': {
        const a = go(n.arg);
        expect(a, n.op === '!' ? 'boolean' : 'number', `operand of ${n.op}`, n.pos);
        return n.op === '!' ? 'boolean' : 'number';
      }
      case 'binary': {
        const l = go(n.l);
        const r = go(n.r);
        switch (n.op) {
          case '+': case '-': case '*': case '/': case '%':
            expect(l, 'number', `left operand of ${n.op}`, n.pos);
            expect(r, 'number', `right operand of ${n.op}`, n.pos);
            return 'number';
          case '&': return 'text';
          case '&&': case '||':
            expect(l, 'boolean', `left operand of ${n.op}`, n.pos);
            expect(r, 'boolean', `right operand of ${n.op}`, n.pos);
            return 'boolean';
          case '=': case '!=':
            if (l === 'money' || r === 'money') throw new ExprError('Cannot compare money values; use CURRENCYCONVERT', n.pos);
            unify(l, r, n.pos);
            return 'boolean';
          default: {
            if (l === 'money' || r === 'money' || l === 'boolean' || r === 'boolean') {
              throw new ExprError(`Cannot order ${l} and ${r}`, n.pos);
            }
            unify(l, r, n.pos);
            return 'boolean';
          }
        }
      }
      case 'call': {
        const sig = FUNCTIONS[n.name];
        if (!sig) throw new ExprError(`Unknown function ${n.name}`, n.pos);
        if (n.args.length < sig.min || n.args.length > sig.max) {
          throw new ExprError(`${n.name} takes ${sig.min === sig.max ? sig.min : `${sig.min}-${sig.max}`} argument(s)`, n.pos);
        }
        const ts = n.args.map(go);
        return sig.check(ts, n.args, n.pos);
      }
    }
  };
  const type = go(node);
  return { type, types };
}

export type Diagnostic = { message: string; pos: number };

/** Parse + typecheck for editors: never throws. */
export function validateExpression(
  src: string,
  resolve: FieldTypeResolver,
  opts: { expect?: ExprType } = {},
): { ok: true; ast: ExprNode; type: ExprType; types: Map<ExprNode, ExprType> } | { ok: false; error: Diagnostic } {
  try {
    const ast = parseExpression(src);
    const { type, types } = typecheck(ast, resolve);
    if (opts.expect && !isLoose(type) && type !== opts.expect) {
      if (!(opts.expect === 'datetime' && type === 'date')) {
        return { ok: false, error: { message: `Expression must return ${opts.expect}, got ${type}`, pos: 0 } };
      }
    }
    return { ok: true, ast, type, types };
  } catch (e) {
    if (e instanceof ExprError) return { ok: false, error: { message: e.message, pos: e.pos } };
    throw e;
  }
}
