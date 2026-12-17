import { sql, SQL } from 'drizzle-orm';
import {
  COMPOSITE_SUBFIELDS, relativeRange, storageKind, validateFilterShape,
  type Filter, type FilterOp, type RelativeValue, type StorageKind,
} from '@kasuwa/shared';
import { badRequest } from '../http/problem';
import { fieldColumn, jsonColumnOf, type FieldMeta, type ObjectMeta } from '../metadata/metadata.types';
import type { FormulaSet } from './formula-port';

/** The row alias used by every records query. */
const R = sql.raw('r');
export const col = (name: string): SQL => sql`${R}.${sql.identifier(name)}`;

export type ResolvedField = {
  path: string;
  field: FieldMeta;
  sub?: string;
  /** Expression typed per `kind` (comparable, sortable). */
  expr: SQL;
  kind: StorageKind;
  /** Underlying jsonb/array-valued expression when `kind` is 'json'. */
  isArray: boolean;
};

const PG_TYPE: Record<StorageKind, string> = {
  text: 'text', uuid: 'uuid', numeric: 'numeric', boolean: 'boolean', timestamptz: 'timestamptz', date: 'date', float: 'double precision', json: 'jsonb',
};

/** Convenience sub-field when a composite field is filtered/sorted without a sub-path (`name` -> full name text). */
const DEFAULT_SUB: Partial<Record<string, string>> = {
  EMAILS: 'primaryEmail', PHONES: 'primaryPhoneNumber', LINKS: 'primaryLinkUrl', CURRENCY: 'amountMinor', ACTOR: 'name', RICH_TEXT: 'markdown',
};

function baseJsonb(obj: ObjectMeta, f: FieldMeta): SQL {
  // Raw jsonb (or typed column) holding this field's value.
  return f.isCustom ? sql`${col(jsonColumnOf(obj))}->${f.apiName}` : col(fieldColumn(f));
}

function textOf(obj: ObjectMeta, f: FieldMeta): SQL {
  return f.isCustom ? sql`${col(jsonColumnOf(obj))}->>${f.apiName}` : col(fieldColumn(f));
}

function castExpr(textExpr: SQL, kind: StorageKind): SQL {
  switch (kind) {
    case 'text': return textExpr;
    case 'uuid': return sql`(${textExpr})::uuid`;
    case 'numeric': return sql`(${textExpr})::numeric`;
    case 'boolean': return sql`(${textExpr})::boolean`;
    case 'timestamptz': return sql`(${textExpr})::timestamptz`;
    case 'date': return sql`(${textExpr})::date`;
    case 'float': return sql`(${textExpr})::double precision`;
    case 'json': return textExpr;
  }
}

/** Resolves `field` or `field.sub` against metadata into a typed SQL expression. Throws 400 on unknown paths. */
export function resolveField(obj: ObjectMeta, path: string, formulas?: FormulaSet): ResolvedField {
  const [name, sub, ...rest] = path.split('.');
  const field = obj.fields.find((f) => f.apiName === name && f.isActive);
  if (!field || rest.length) throw badRequest(`Unknown field "${path}" on ${obj.apiName}`, [{ field: path, message: 'Unknown field' }]);
  if (field.type === 'FORMULA') {
    const fx = formulas?.get(field.apiName);
    if (!fx) throw badRequest(`Formula field "${name}" cannot be queried`, [{ field: path, message: 'Unsupported' }]);
    if (sub) throw badRequest(`"${name}" has no sub-fields`, [{ field: path, message: 'No sub-fields' }]);
    return { path, field, expr: fx.expr, kind: fx.kind, isArray: false };
  }

  const composite = COMPOSITE_SUBFIELDS[field.type];
  if (composite) {
    let subName = sub;
    if (!subName && field.type === 'FULL_NAME') {
      const j = baseJsonb(obj, field);
      return { path, field, expr: sql`btrim(concat_ws(' ', ${j}->>'firstName', ${j}->>'lastName'))`, kind: 'text', isArray: false };
    }
    subName ??= DEFAULT_SUB[field.type];
    if (!subName) return { path, field, expr: baseJsonb(obj, field), kind: 'json', isArray: false };
    const subKind = composite[subName];
    if (!subKind) {
      throw badRequest(`Unknown sub-field "${path}"`, [{ field: path, message: `Allowed: ${Object.keys(composite).join(', ')}` }]);
    }
    const j = baseJsonb(obj, field);
    if (subKind === 'json') return { path, field, sub: subName, expr: sql`${j}->${subName}`, kind: 'json', isArray: true };
    return { path, field, sub: subName, expr: castExpr(sql`${j}->>${subName}`, subKind), kind: subKind, isArray: false };
  }
  if (sub) throw badRequest(`"${name}" has no sub-fields`, [{ field: path, message: 'No sub-fields' }]);

  const kind = storageKind(field.type);
  const isArray = field.type === 'MULTI_SELECT' || field.type === 'ARRAY';
  const expr = field.isCustom ? castExpr(textOf(obj, field), kind === 'json' ? 'json' : kind) : col(fieldColumn(field));
  return { path, field, expr: kind === 'json' && field.isCustom ? baseJsonb(obj, field) : expr, kind, isArray };
}

/** A parameter cast to the Postgres type of `kind`. */
export function param(value: unknown, kind: StorageKind, path: string): SQL {
  const bad = () => badRequest(`Invalid value for "${path}"`, [{ field: path, message: `Expected ${kind}` }]);
  switch (kind) {
    case 'text':
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') throw bad();
      return sql`${String(value)}::text`;
    case 'uuid':
      if (typeof value !== 'string') throw bad();
      return sql`${value}::uuid`;
    case 'numeric':
    case 'float':
      if (!(typeof value === 'number' && Number.isFinite(value)) && !(typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value))) throw bad();
      return sql`${String(value)}::${sql.raw(PG_TYPE[kind])}`;
    case 'boolean':
      if (typeof value !== 'boolean') throw bad();
      return sql`${value}::boolean`;
    case 'timestamptz':
    case 'date':
      if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw bad();
      return sql`${value}::${sql.raw(PG_TYPE[kind])}`;
    case 'json':
      return sql`${JSON.stringify(value)}::jsonb`;
  }
}

const likeEscape = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export function emptyCheck(f: ResolvedField): SQL {
  if (f.kind === 'text') return sql`(${f.expr} is null or ${f.expr} = '')`;
  if (f.kind === 'json') return sql`(${f.expr} is null or ${f.expr} in ('null'::jsonb, '[]'::jsonb, '{}'::jsonb))`;
  return sql`${f.expr} is null`;
}

function compileOp(f: ResolvedField, op: FilterOp, value: unknown, now: Date): SQL {
  const k = f.kind;
  const orderable = k !== 'json';
  switch (op) {
    case 'eq':
      return value === null ? emptyCheck(f) : sql`${f.expr} = ${param(value, k, f.path)}`;
    case 'neq':
      return value === null ? sql`not ${emptyCheck(f)}` : sql`${f.expr} is distinct from ${param(value, k, f.path)}`;
    case 'gt': case 'gte': case 'lt': case 'lte': {
      if (!orderable) throw badRequest(`"${op}" is not supported on ${f.path}`, [{ field: f.path, message: 'Not orderable' }]);
      const o = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[op];
      return sql`${f.expr} ${sql.raw(o)} ${param(value, k, f.path)}`;
    }
    case 'in': case 'nin': {
      const list = value as unknown[];
      if (list.length === 0) return op === 'in' ? sql`false` : sql`true`;
      if (list.length > 1000) throw badRequest('Too many values in list', [{ field: f.path, message: 'Max 1000' }]);
      const params = sql.join(list.map((v) => param(v, f.isArray ? 'text' : k, f.path)), sql`, `);
      const arrayKind = f.isArray ? sql`exists (select 1 from jsonb_array_elements_text(${f.expr}) e(v) where e.v in (${params}))` : null;
      const hit = arrayKind ?? sql`${f.expr} in (${params})`;
      return op === 'in' ? hit : sql`not coalesce(${hit}, false)`;
    }
    case 'contains': case 'notContains': {
      let hit: SQL;
      if (f.isArray) hit = sql`${f.expr} @> ${JSON.stringify([value])}::jsonb`;
      else if (k === 'text') hit = sql`${f.expr} ilike ${`%${likeEscape(String(value))}%`}`;
      else hit = sql`${f.expr}::text ilike ${`%${likeEscape(String(value))}%`}`;
      return op === 'contains' ? hit : sql`not coalesce(${hit}, false)`;
    }
    case 'startsWith':
      return sql`${f.expr}::text ilike ${`${likeEscape(String(value))}%`}`;
    case 'isEmpty':
      return emptyCheck(f);
    case 'isNotEmpty':
      return sql`not ${emptyCheck(f)}`;
    case 'between': {
      if (!orderable) throw badRequest(`"between" is not supported on ${f.path}`, [{ field: f.path, message: 'Not orderable' }]);
      const [a, b] = value as [unknown, unknown];
      return sql`${f.expr} between ${param(a, k, f.path)} and ${param(b, k, f.path)}`;
    }
    case 'relative': {
      if (k !== 'timestamptz' && k !== 'date') throw badRequest(`"relative" needs a date field (${f.path})`, [{ field: f.path, message: 'Not a date' }]);
      const { from, to } = relativeRange(value as RelativeValue, now);
      return sql`(${f.expr} >= ${from.toISOString()}::timestamptz and ${f.expr} < ${to.toISOString()}::timestamptz)`;
    }
  }
}

/** Compiles the filter DSL to a parameterised predicate. Field paths are validated against metadata. */
export function compileFilter(obj: ObjectMeta, filter: Filter | undefined | null, now: Date = new Date(), formulas?: FormulaSet): SQL | null {
  if (!filter) return null;
  const errors = validateFilterShape(filter);
  if (errors.length) throw badRequest('Invalid filter', errors.map((e) => ({ field: e.path || 'filter', message: e.message })));
  return compileNode(obj, filter, now, formulas);
}

function compileNode(obj: ObjectMeta, node: Filter, now: Date, formulas?: FormulaSet): SQL | null {
  const parts: SQL[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (value === undefined) continue;
    if (key === 'and' || key === 'or') {
      const kids = (value as Filter[]).map((f) => compileNode(obj, f, now, formulas)).filter((x): x is SQL => x !== null);
      if (kids.length) parts.push(sql`(${sql.join(kids, key === 'and' ? sql` and ` : sql` or `)})`);
    } else if (key === 'not') {
      const inner = compileNode(obj, value as Filter, now, formulas);
      if (inner) parts.push(sql`not coalesce(${inner}, false)`);
    } else {
      const f = resolveField(obj, key, formulas);
      for (const [op, v] of Object.entries(value as Record<string, unknown>)) {
        parts.push(compileOp(f, op as FilterOp, v, now));
      }
    }
  }
  return parts.length ? (parts.length === 1 ? parts[0]! : sql`(${sql.join(parts, sql` and `)})`) : null;
}

// ---- sorting and keyset pagination ---------------------------------------------

export type SortInput = { field: string; direction?: 'asc' | 'desc' };
export type SortSpec = { rf: ResolvedField; dir: 'asc' | 'desc' };

/** Accepts `name:asc,createdAt:desc` or an array of `{field, direction}`. */
export function normaliseSort(input: unknown): SortInput[] {
  if (input === undefined || input === null || input === '') return [];
  if (typeof input === 'string') {
    return input.split(',').filter(Boolean).map((part) => {
      const [field, dir] = part.trim().split(':');
      return { field: field!, direction: dir?.toLowerCase() === 'desc' ? 'desc' : 'asc' } as SortInput;
    });
  }
  if (Array.isArray(input)) return input as SortInput[];
  throw badRequest('Invalid sort', [{ field: 'sort', message: 'Expected "field:dir,field:dir" or an array' }]);
}

export function buildSort(obj: ObjectMeta, input: SortInput[], formulas?: FormulaSet): SortSpec[] {
  const specs = (input.length ? input : [{ field: 'createdAt', direction: 'desc' as const }]).slice(0, 3).map((s) => {
    const rf = resolveField(obj, s.field, formulas);
    if (rf.kind === 'json') throw badRequest(`Cannot sort by ${s.field}`, [{ field: s.field, message: 'Not sortable' }]);
    return { rf, dir: s.direction === 'desc' ? ('desc' as const) : ('asc' as const) };
  });
  if (!specs.some((s) => s.rf.path === 'id')) specs.push({ rf: resolveField(obj, 'id'), dir: specs[specs.length - 1]!.dir });
  return specs;
}

export const sortSignature = (specs: SortSpec[]): string => specs.map((s) => `${s.rf.path}:${s.dir}`).join(',');

/** Columns that are NOT NULL in every table. An explicit `nulls last` on them is a no-op, but it stops Postgres using the (tenant, created_at desc, id desc) list index and forces a sort of the whole table. */
const NEVER_NULL = new Set(['id', 'createdAt']);

export function orderBy(specs: SortSpec[]): SQL {
  return sql.join(specs.map((s) => (NEVER_NULL.has(s.rf.path) ? sql`${s.rf.expr} ${sql.raw(s.dir)}` : sql`${s.rf.expr} ${sql.raw(s.dir)} nulls last`)), sql`, `);
}

/** Selects each sort key as text so the cursor can carry it. */
export function sortKeySelects(specs: SortSpec[]): SQL {
  return sql.join(specs.map((s, i) => sql`(${s.rf.expr})::text as ${sql.identifier(`__k${i}`)}`), sql`, `);
}

/** Rows strictly after the cursor, for order `expr dir nulls last`. */
export function keysetAfter(specs: SortSpec[], values: (string | null)[]): SQL {
  const branches: SQL[] = [];
  for (let i = 0; i < specs.length; i++) {
    const eqs: SQL[] = [];
    for (let j = 0; j < i; j++) {
      const sj = specs[j]!;
      const vj = values[j] ?? null;
      eqs.push(vj === null ? sql`${sj.rf.expr} is null` : sql`${sj.rf.expr} = ${sql`${vj}`}::${sql.raw(PG_TYPE[sj.rf.kind])}`);
    }
    const s = specs[i]!;
    const v = values[i] ?? null;
    // Nulls sort last in both directions: after a null there is nothing; after a value come "further" values and nulls.
    if (v === null) continue;
    const cmp = s.dir === 'asc' ? sql`>` : sql`<`;
    const after = sql`(${s.rf.expr} ${cmp} ${sql`${v}`}::${sql.raw(PG_TYPE[s.rf.kind])} or ${s.rf.expr} is null)`;
    branches.push(sql`(${sql.join([...eqs, after], sql` and `)})`);
  }
  return branches.length ? sql`(${sql.join(branches, sql` or `)})` : sql`false`;
}

export const encodeCursor = (sig: string, values: (string | null)[]): string => Buffer.from(JSON.stringify({ s: sig, v: values })).toString('base64url');

export function decodeCursor(cursor: string, sig: string): (string | null)[] {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { s: string; v: (string | null)[] };
    if (parsed.s !== sig || !Array.isArray(parsed.v)) throw new Error('mismatch');
    return parsed.v;
  } catch {
    throw badRequest('Invalid or stale cursor', [{ field: 'cursor', message: 'Cursor does not match the current sort' }]);
  }
}
