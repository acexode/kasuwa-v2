import { ExprError, type ExprNode, type ExprType } from './types';

export type SqlCompileOptions = {
  /** Static types from typecheck(). */
  types: Map<ExprNode, ExprType>;
  /** SQL for a field path. Must yield: number→numeric, text→text, boolean, date→date, datetime→timestamptz, money→jsonb. */
  column: (path: string[]) => string | undefined;
  /** Registers a bound value and returns its placeholder (e.g. `$3`). */
  param: (value: unknown) => string;
};

/** Collects bound values; `offset` lets the caller embed the fragment in a larger statement. */
export function createParamSink(offset = 0) {
  const values: unknown[] = [];
  return {
    values,
    param: (v: unknown) => {
      values.push(v);
      return `$${offset + values.length}`;
    },
  };
}

const MS: Record<string, number> = { second: 1000, minute: 60, hour: 3600, day: 86400, week: 604800 };
const FMT_DATE = `'YYYY-MM-DD'`;
const FMT_TS = `'YYYY-MM-DD"T"HH24:MI:SS"Z"'`;

/** Naive UTC timestamp for date arithmetic. */
const ts = (sql: string, t: ExprType | undefined) => (t === 'date' ? `(${sql})::timestamp` : `(${sql} AT TIME ZONE 'UTC')`);
const dateOf = (sql: string, t: ExprType | undefined) => (t === 'date' ? `(${sql})` : `(${sql} AT TIME ZONE 'UTC')::date`);
const back = (tsSql: string, t: ExprType | undefined) => (t === 'date' ? `(${tsSql})::date` : `((${tsSql}) AT TIME ZONE 'UTC')`);
const textOf = (sql: string, t: ExprType | undefined) => {
  switch (t) {
    case 'date': return `to_char(${sql}, ${FMT_DATE})`;
    case 'datetime': return `to_char(${sql} AT TIME ZONE 'UTC', ${FMT_TS})`;
    case 'number': return `trim_scale(${sql})::text`;
    default: return `(${sql})::text`;
  }
};

export function compileToSql(node: ExprNode, o: SqlCompileOptions): string {
  const tOf = (n: ExprNode) => o.types.get(n);
  const c = (n: ExprNode): string => compileToSql(n, o);
  const unit = (n: ExprNode) => (n as { v: string }).v.toLowerCase();
  const int = (n: ExprNode) => `trunc(${c(n)})::int`;

  switch (node.k) {
    case 'num': return `${o.param(node.v)}::numeric`;
    case 'str': return `${o.param(node.v)}::text`;
    case 'bool': return node.v ? 'TRUE' : 'FALSE';
    case 'null': return 'NULL';
    case 'field': {
      const col = o.column(node.path);
      if (!col) throw new ExprError(`Unknown field '${node.path.join('.')}'`, node.pos);
      return `(${col})`;
    }
    case 'unary': return node.op === '!' ? `(NOT ${c(node.arg)})` : `(-${c(node.arg)})`;
    case 'binary': {
      const l = c(node.l);
      const r = c(node.r);
      switch (node.op) {
        case '+': case '-': case '*': return `(${l} ${node.op} ${r})`;
        case '/': return `(${l} / NULLIF(${r}, 0))`;
        case '%': return `mod(${l}, NULLIF(${r}, 0))`;
        case '&': return `concat(${textOf(l, tOf(node.l))}, ${textOf(r, tOf(node.r))})`;
        case '&&': return `(${l} AND ${r})`;
        case '||': return `(${l} OR ${r})`;
        case '=': return `(${l} = ${r})`;
        case '!=': return `(${l} <> ${r})`;
        default: {
          const text = tOf(node.l) === 'text' || tOf(node.r) === 'text';
          // "C" collation keeps text ordering identical to the TypeScript evaluator.
          return text ? `(${l} COLLATE "C" ${node.op} ${r} COLLATE "C")` : `(${l} ${node.op} ${r})`;
        }
      }
    }
    case 'call': break;
  }

  const a = node.args;
  switch (node.name) {
    case 'IF': return `(CASE WHEN ${c(a[0]!)} IS TRUE THEN ${c(a[1]!)} ELSE ${c(a[2]!)} END)`;
    case 'CASE': {
      const whens: string[] = [];
      for (let i = 1; i < a.length - 1; i += 2) whens.push(`WHEN ${c(a[i]!)} THEN ${c(a[i + 1]!)}`);
      return `(CASE ${c(a[0]!)} ${whens.join(' ')} ELSE ${c(a[a.length - 1]!)} END)`;
    }
    case 'AND': return `(${a.map(c).join(' AND ')})`;
    case 'OR': return `(${a.map(c).join(' OR ')})`;
    case 'NOT': return `(NOT ${c(a[0]!)})`;
    case 'ISBLANK': return tOf(a[0]!) === 'text' ? `(coalesce(${c(a[0]!)}, '') = '')` : `(${c(a[0]!)} IS NULL)`;
    case 'COALESCE': return `coalesce(${a.map((x) => (tOf(x) === 'text' ? `NULLIF(${c(x)}, '')` : c(x))).join(', ')})`;
    case 'CONCAT': return `concat(${a.map((x) => textOf(c(x), tOf(x))).join(', ')})`;
    case 'UPPER': return `upper(${c(a[0]!)})`;
    case 'LOWER': return `lower(${c(a[0]!)})`;
    case 'LEN': return `char_length(${c(a[0]!)})::numeric`;
    case 'LEFT': return `left(${c(a[0]!)}, greatest(${int(a[1]!)}, 0))`;
    case 'RIGHT': return `right(${c(a[0]!)}, greatest(${int(a[1]!)}, 0))`;
    case 'CONTAINS': return `(strpos(${c(a[0]!)}, ${c(a[1]!)}) > 0)`;
    case 'TEXT': return textOf(c(a[0]!), tOf(a[0]!));
    case 'VALUE': {
      const x = c(a[0]!);
      return `(CASE WHEN ${x} ~ ${o.param('^\\s*-?\\d+(\\.\\d+)?\\s*$')}::text THEN btrim(${x})::numeric END)`;
    }
    case 'ROUND': return a.length > 1 ? `round(${c(a[0]!)}, ${int(a[1]!)})` : `round(${c(a[0]!)})`;
    case 'CEIL': return `ceil(${c(a[0]!)})`;
    case 'FLOOR': return `floor(${c(a[0]!)})`;
    case 'ABS': return `abs(${c(a[0]!)})`;
    case 'MIN': return `least(${a.map(c).join(', ')})`;
    case 'MAX': return `greatest(${a.map(c).join(', ')})`;
    case 'TODAY': return `(now() AT TIME ZONE 'UTC')::date`;
    case 'NOW': return 'now()';
    case 'DATEADD': {
      const t = tOf(a[0]!);
      const u = unit(a[2]!);
      const iv = u === 'quarter' ? `interval '3 month'` : `interval '1 ${u}'`;
      return back(`${ts(c(a[0]!), t)} + ${int(a[1]!)} * ${iv}`, t);
    }
    case 'DATEDIFF': {
      const A = ts(c(a[0]!), tOf(a[0]!));
      const B = ts(c(a[1]!), tOf(a[1]!));
      const u = unit(a[2]!);
      const months = `((extract(year from ${A}) - extract(year from ${B})) * 12 + extract(month from ${A}) - extract(month from ${B}))`;
      if (u === 'month') return months;
      if (u === 'quarter') return `trunc(${months} / 3)`;
      if (u === 'year') return `(extract(year from ${A}) - extract(year from ${B}))`;
      return `trunc(extract(epoch from (${A} - ${B})) / ${MS[u]})`;
    }
    case 'DATETRUNC': {
      const t = tOf(a[0]!);
      return back(`date_trunc('${unit(a[1]!)}', ${ts(c(a[0]!), t)})`, t);
    }
    case 'DATEPART': {
      const u = unit(a[1]!);
      const field = u === 'dow' ? 'isodow' : u;
      return `floor(extract(${field} from ${ts(c(a[0]!), tOf(a[0]!))}))`;
    }
    case 'BUSINESSDAYS': {
      const A = dateOf(c(a[0]!), tOf(a[0]!));
      const B = dateOf(c(a[1]!), tOf(a[1]!));
      return `(SELECT count(*) FROM generate_series(${A}, ${B} - 1, interval '1 day') g WHERE extract(isodow from g) < 6)::numeric`;
    }
    case 'CURRENCYCONVERT': {
      const dflt = `(now() AT TIME ZONE 'UTC')::date`;
      if (tOf(a[0]!) === 'money') {
        const m = c(a[0]!);
        const on = a[2] ? dateOf(c(a[2]), tOf(a[2])) : dflt;
        return `kasuwa_fx_convert(((${m}->>'amountMinor')::numeric / 100), ${m}->>'currencyCode', ${c(a[1]!)}, ${on})`;
      }
      const on = a[3] ? dateOf(c(a[3]), tOf(a[3])) : dflt;
      return `kasuwa_fx_convert(${c(a[0]!)}, ${c(a[1]!)}, ${c(a[2]!)}, ${on})`;
    }
    case 'PRIOR': throw new ExprError('PRIOR() is only available in validation rules', node.pos);
    default: throw new ExprError(`Unknown function ${node.name}`, node.pos);
  }
}
