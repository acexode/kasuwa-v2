/**
 * Compiles row-level rules, record shares, hierarchy and access paths into Postgres RLS.
 *
 * Output per (tenant, object): one SQL function `fn(r <table>, lvl int)` and three RESTRICTIVE policies
 * (select, update, delete) that AND with the standard tenant policy. Restrictive policies never widen access.
 * `lvl` is 1 for read, 2 for write; shares grant by rank (read=1, edit=2, full=3).
 *
 * Pure: no database access. `RlsSyncService` applies the output.
 */
import { createHash } from 'node:crypto';

export type RuleOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'nin' | 'isNull' | 'isNotNull' | 'contains' | 'startsWith';
export const RULE_OPS: RuleOp[] = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'nin', 'isNull', 'isNotNull', 'contains', 'startsWith'];

export type RuleNode =
  | { and: RuleNode[] }
  | { or: RuleNode[] }
  | { not: RuleNode }
  | { any: true }
  | { field: string; op: RuleOp; value?: unknown; ref?: string };

export type FieldKind = 'uuid' | 'text' | 'number' | 'boolean' | 'timestamp';
/** `expr` is a SQL expression over the row alias `r` (e.g. `r.owner_id`, `r.custom->>'region'`). */
export type ResolvedField = { expr: string; kind: FieldKind };
export type FieldResolver = (path: string) => ResolvedField | null;

export type RoleRule = { roleId: string; predicate: RuleNode };
export type PathHop = { fromExpr: string; toTable: string; toObjectId?: string };

export type CompileInput = {
  tenantId: string;
  objectId: string;
  table: string;
  /** Present for custom objects stored in `custom_record`; scopes the policy to that object's rows. */
  objectColumnId?: string;
  isPrivate: boolean;
  /** SQL over `r` giving the owning member id, or null if the table has none. */
  ownerExpr: string | null;
  /** SQL over `r` giving the creating member id. */
  creatorExpr: string | null;
  rules: RoleRule[];
  paths: PathHop[][];
  resolver: FieldResolver;
};

export type CompileOutput =
  | { active: false }
  | { active: true; functionName: string; functionSql: string; policyNames: string[]; policySql: string[]; dropSql: string[] };

export class RuleCompileError extends Error {}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDENT_RE = /^[a-z_][a-z0-9_]*$/;
const MAX_DEPTH = 8;
const MAX_NODES = 60;

function ident(name: string): string {
  if (!IDENT_RE.test(name)) throw new RuleCompileError(`Unsafe identifier "${name}"`);
  return `"${name}"`;
}

function strLit(v: string): string {
  if (v.includes('\0')) throw new RuleCompileError('NUL in literal');
  // standard_conforming_strings is on, so only the quote needs doubling.
  return `'${v.replace(/'/g, "''")}'`;
}

const SQL_TYPE: Record<FieldKind, string> = { uuid: 'uuid', text: 'text', number: 'numeric', boolean: 'boolean', timestamp: 'timestamptz' };

function literal(kind: FieldKind, v: unknown): string {
  switch (kind) {
    case 'uuid':
      if (typeof v !== 'string' || !UUID_RE.test(v)) throw new RuleCompileError(`Expected a uuid, got ${JSON.stringify(v)}`);
      return `${strLit(v.toLowerCase())}::uuid`;
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new RuleCompileError(`Expected a number, got ${JSON.stringify(v)}`);
      return `(${String(v)})::numeric`;
    case 'boolean':
      if (typeof v !== 'boolean') throw new RuleCompileError(`Expected a boolean, got ${JSON.stringify(v)}`);
      return v ? 'true' : 'false';
    case 'timestamp':
      if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw new RuleCompileError(`Expected an ISO date, got ${JSON.stringify(v)}`);
      return `${strLit(v)}::timestamptz`;
    case 'text':
      if (typeof v !== 'string') throw new RuleCompileError(`Expected a string, got ${JSON.stringify(v)}`);
      return strLit(v);
  }
}

type Ref = { sql: string; array: boolean; kind: FieldKind };

/** `currentMember.<x>`: the caller's identity, resolved by Postgres at query time. */
function compileRef(ref: string, target: FieldKind): Ref {
  const m = /^currentMember\.([A-Za-z][A-Za-z0-9_]{0,40})$/.exec(ref);
  if (!m) throw new RuleCompileError(`Unknown reference "${ref}"`);
  const attr = m[1]!;
  switch (attr) {
    case 'id':
      return { sql: '(select kasuwa_ctx_member_id())', array: false, kind: 'uuid' };
    case 'userId':
      return { sql: '(select kasuwa_current_user())', array: false, kind: 'uuid' };
    case 'teamIds':
      return { sql: '((select kasuwa_ctx_team_ids())::uuid[])', array: true, kind: 'uuid' };
    case 'programmeIds':
      return { sql: '((select kasuwa_ctx_programme_ids())::uuid[])', array: true, kind: 'uuid' };
    case 'roleIds':
      return { sql: '((select kasuwa_ctx_role_ids())::uuid[])', array: true, kind: 'uuid' };
    default: {
      const base = `(select kasuwa_ctx_member_attr(${strLit(attr)}))`;
      return { sql: target === 'text' ? base : `${base}::${SQL_TYPE[target]}`, array: false, kind: target };
    }
  }
}

class Budget {
  nodes = 0;
}

function compileNode(node: RuleNode, resolver: FieldResolver, depth: number, budget: Budget): string {
  if (depth > MAX_DEPTH) throw new RuleCompileError('Rule is nested too deeply');
  if (++budget.nodes > MAX_NODES) throw new RuleCompileError('Rule has too many conditions');
  if (typeof node !== 'object' || node === null) throw new RuleCompileError('Invalid rule node');
  if ('any' in node) throw new RuleCompileError('"any" must be the whole rule');
  if ('and' in node || 'or' in node) {
    const kids = 'and' in node ? node.and : node.or;
    if (!Array.isArray(kids) || kids.length === 0) throw new RuleCompileError('and/or needs at least one child');
    const parts = kids.map((k) => compileNode(k, resolver, depth + 1, budget));
    return `(${parts.join('and' in node ? ' and ' : ' or ')})`;
  }
  if ('not' in node) return `(not ${compileNode(node.not, resolver, depth + 1, budget)})`;

  const field = resolver(node.field);
  if (!field) throw new RuleCompileError(`Unknown field "${node.field}"`);
  if (!RULE_OPS.includes(node.op)) throw new RuleCompileError(`Unknown operator "${String(node.op)}"`);
  const left = `(${field.expr})`;
  const kind = field.kind;

  if (node.op === 'isNull') return `(${left} is null)`;
  if (node.op === 'isNotNull') return `(${left} is not null)`;

  const ref = node.ref !== undefined ? compileRef(node.ref, kind) : null;
  const isList = node.op === 'in' || node.op === 'nin';

  let rhs: string;
  let usesAny = false;
  if (ref) {
    if (ref.kind !== kind) throw new RuleCompileError(`"${node.ref}" is a ${ref.kind} but "${node.field}" is a ${kind}`);
    rhs = ref.sql;
    usesAny = ref.array;
  } else if (isList) {
    if (!Array.isArray(node.value)) throw new RuleCompileError('in/nin needs a list');
    if (node.value.length === 0) return node.op === 'in' ? 'false' : 'true';
    if (node.value.length > 200) throw new RuleCompileError('List is too long');
    rhs = `array[${node.value.map((v) => literal(kind, v)).join(', ')}]::${SQL_TYPE[kind]}[]`;
    usesAny = true;
  } else {
    rhs = literal(kind, node.value);
  }

  // coalesce keeps the logic two-valued, so `not` over a NULL comparison behaves predictably.
  switch (node.op) {
    case 'eq':
    case 'in':
      return `coalesce(${left} = ${usesAny ? `any(${rhs})` : rhs}, false)`;
    case 'neq':
    case 'nin':
      return `coalesce(not (${left} = ${usesAny ? `any(${rhs})` : rhs}), false)`;
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      if (usesAny) throw new RuleCompileError('Comparison needs a scalar value');
      if (kind === 'uuid' || kind === 'boolean') throw new RuleCompileError(`Cannot order ${kind} values`);
      const sym = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[node.op];
      return `coalesce(${left} ${sym} ${rhs}, false)`;
    }
    case 'contains':
    case 'startsWith': {
      if (kind !== 'text' || usesAny || ref) throw new RuleCompileError('contains/startsWith needs a text literal');
      const raw = String(node.value).replace(/[\\%_]/g, (c) => `\\${c}`);
      const pat = node.op === 'contains' ? `%${raw}%` : `${raw}%`;
      return `coalesce(${left} ilike ${strLit(pat)}, false)`;
    }
    default:
      throw new RuleCompileError('Unsupported operator');
  }
}

/** Validates and compiles one rule tree to a SQL boolean expression over `r`. Returns null for `{ any: true }`. */
export function compilePredicate(node: RuleNode, resolver: FieldResolver): string | null {
  if (typeof node === 'object' && node !== null && 'any' in node) return node.any === true ? null : 'false';
  return compileNode(node, resolver, 0, new Budget());
}

export function rlsNames(tenantId: string, objectId: string): { fn: string; policies: [string, string, string] } {
  const h = createHash('md5').update(`${tenantId}:${objectId}`).digest('hex').slice(0, 16);
  const fn = `kasuwa_rls_${h}`;
  return { fn, policies: [`${fn}_sel`, `${fn}_upd`, `${fn}_del`] };
}

function pathSql(hops: PathHop[]): string {
  if (hops.length === 0 || hops.length > 3) throw new RuleCompileError('An access path has 1 to 3 hops');
  let out = 'true';
  for (let i = hops.length - 1; i >= 0; i--) {
    const h = hops[i]!;
    const alias = `a${i + 1}`;
    const scope = h.toObjectId ? ` and ${alias}.object_id = ${strLit(h.toObjectId)}::uuid` : '';
    // Intermediate and final rows are read under their own RLS, so a path only grants what the caller may already see there.
    out = `exists (select 1 from ${ident(h.toTable)} ${alias} where ${alias}.id = ${h.fromExpr.replace(/\br\./g, i === 0 ? 'r.' : `a${i}.`)}${scope} and ${alias}.deleted_at is null and ${out})`;
  }
  return out;
}

export function compileObjectAccess(input: CompileInput): CompileOutput {
  const ruled = input.rules.filter((r) => !('any' in r.predicate));
  const anyRoles = input.rules.filter((r) => 'any' in r.predicate).map((r) => r.roleId);
  for (const id of [input.tenantId, input.objectId, ...input.rules.map((r) => r.roleId), ...(input.objectColumnId ? [input.objectColumnId] : [])]) {
    if (!UUID_RE.test(id)) throw new RuleCompileError(`Bad id "${id}"`);
  }

  // Nothing restricts this object: no policy at all.
  if (!input.isPrivate && ruled.length === 0) return { active: false };

  const names = rlsNames(input.tenantId, input.objectId);
  const uuidArr = (ids: string[]): string => `array[${ids.map((i) => `${strLit(i)}::uuid`).join(', ')}]::uuid[]`;
  const roles = '((select kasuwa_ctx_role_ids())::uuid[])';
  const me = '(select kasuwa_ctx_member_id())';

  const unrestricted = input.isPrivate
    ? anyRoles.length > 0
      ? `${roles} && ${uuidArr(anyRoles)}`
      : 'false'
    : `not (${roles} <@ ${uuidArr(ruled.map((r) => r.roleId))})`;

  const grants: string[] = [];
  if (input.isPrivate) {
    if (input.ownerExpr) grants.push(`${input.ownerExpr} = ${me}`);
    if (input.creatorExpr) grants.push(`${input.creatorExpr} = ${me}`);
  }
  for (const rule of ruled) {
    const sql = compilePredicate(rule.predicate, input.resolver);
    if (sql) grants.push(`(${strLit(rule.roleId)}::uuid = any (${roles}) and ${sql})`);
  }
  grants.push(`kasuwa_share_rank(${strLit(input.objectId)}::uuid, r.id) >= lvl`);
  const subject = [input.ownerExpr, input.creatorExpr].filter((x): x is string => !!x);
  if (subject.length) grants.push(`(lvl <= 1 and kasuwa_member_is_subordinate(coalesce(${subject.join(', ')})))`);
  for (const p of input.paths) grants.push(`(lvl <= 1 and ${pathSql(p)})`);

  const table = ident(input.table);
  const fn = ident(names.fn);
  const functionSql = `create or replace function ${fn}(r ${table}, lvl integer) returns boolean language sql stable as $fn$
  select ${unrestricted} or ${grants.map((g) => `(${g})`).join('\n    or ')}
$fn$`;

  const policyTenant = `tenant_id <> ${strLit(input.tenantId)}::uuid`;
  const objectScope = input.objectColumnId ? ` or object_id <> ${strLit(input.objectColumnId)}::uuid` : '';
  const pol = (name: string, cmd: 'select' | 'update' | 'delete', lvl: number): string =>
    `create policy ${ident(name)} on ${table} as restrictive for ${cmd} using (${policyTenant}${objectScope} or ${fn}(${table}, ${lvl}))`;

  return {
    active: true,
    functionName: names.fn,
    functionSql,
    policyNames: [...names.policies],
    policySql: [pol(names.policies[0], 'select', 1), pol(names.policies[1], 'update', 2), pol(names.policies[2], 'delete', 2)],
    dropSql: names.policies.map((p) => `drop policy if exists ${ident(p)} on ${table}`),
  };
}
