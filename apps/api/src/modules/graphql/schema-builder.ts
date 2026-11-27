import { createGraphQLError, createSchema } from 'graphql-yoga';
import type { FieldType } from '@kasuwa/shared';
import type { FieldMeta, ObjectMeta, MetadataSnapshot } from '../../core/metadata/metadata.types';

// The schema is produced as SDL plus resolver maps and assembled by graphql-yoga's own `createSchema`, so only one
// instance of the `graphql` package is ever involved (mixing CJS and ESM copies breaks instanceof checks).

/** The operations the schema needs from the rest of the app; tests may stub it. */
export type GqlBackend = {
  list(ctx: unknown, object: string, q: { filter?: unknown; sort?: unknown; cursor?: string; limit?: number; withDeleted?: boolean }): Promise<{
    data: Record<string, unknown>[]; pageInfo: { endCursor: string | null; hasNextPage: boolean }; totalCount: number;
  }>;
  get(ctx: unknown, object: string, id: string, withDeleted?: boolean): Promise<Record<string, unknown> | null>;
  create(ctx: unknown, object: string, data: Record<string, unknown>[]): Promise<Record<string, unknown>[]>;
  update(ctx: unknown, object: string, ids: string[], data: Record<string, unknown>): Promise<Record<string, unknown>[]>;
  remove(ctx: unknown, object: string, ids: string[], hard: boolean): Promise<void>;
  restore(ctx: unknown, object: string, ids: string[]): Promise<Record<string, unknown>[]>;
  aggregate(ctx: unknown, object: string, q: Record<string, unknown>): Promise<unknown>;
  merge(ctx: unknown, object: string, input: { survivorId: string; mergeIds: string[]; fieldPriority?: Record<string, string> }): Promise<unknown>;
  /** Formula/rollup values keyed by record id, for objects that have formula fields. */
  formulaValues(ctx: unknown, object: string, ids: string[]): Promise<Record<string, Record<string, unknown>>>;
};

export type GqlContext = { ctx: never };
type Row = Record<string, unknown>;
type Resolver = (src: unknown, args: Record<string, unknown>, c: GqlContext) => unknown;

const pascal = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const camel = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const clean = (s: string) => s.replace(/[^A-Za-z0-9]/g, '');

const SCALAR_OF: Partial<Record<FieldType, string>> = {
  TEXT: 'String', SELECT: 'String', DATE: 'String', DATE_TIME: 'String', NUMERIC: 'String',
  UUID: 'ID', RELATION: 'ID', NUMBER: 'Float', RATING: 'Int', POSITION: 'Float', BOOLEAN: 'Boolean',
  MULTI_SELECT: '[String!]',
};
const gqlTypeOf = (f: FieldMeta): string => (f.type === 'FORMULA' ? 'JSON' : (SCALAR_OF[f.type] ?? 'JSON'));

/** Maps objects to GraphQL names; collisions are resolved deterministically. */
export function namesFor(objects: ObjectMeta[]) {
  const used = new Set<string>(['Query', 'Mutation', 'PageInfo', 'JSON']);
  const out = new Map<string, { type: string; one: string; many: string }>();
  for (const o of objects) {
    let type = pascal(clean(o.apiName)) || 'Object';
    while (used.has(type) || used.has(`${type}Connection`) || used.has(`${type}Edge`)) type += 'Object';
    used.add(type);
    used.add(`${type}Connection`);
    used.add(`${type}Edge`);
    let many = camel(clean(o.labelPlural)) || `${o.apiName}s`;
    if (many === o.apiName) many = `${o.apiName}List`;
    out.set(o.apiName, { type, one: o.apiName, many });
  }
  return out;
}

const toGqlError = (e: unknown) => {
  const x = e as { getStatus?: () => number; message?: string; errors?: unknown; response?: { detail?: string } };
  if (typeof x?.getStatus === 'function') {
    return createGraphQLError(x.response?.detail ?? x.message ?? 'Request failed', { extensions: { status: x.getStatus(), errors: x.errors } });
  }
  return e instanceof Error && e.name === 'GraphQLError' ? e : createGraphQLError('Internal error', { extensions: { status: 500 } });
};
const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    throw toGqlError(e);
  }
};

const JSON_SCALAR = {
  serialize: (v: unknown) => v,
  parseValue: (v: unknown) => v,
  parseLiteral: function lit(ast: { kind: string; value?: unknown; values?: unknown[]; fields?: { name: { value: string }; value: unknown }[] }): unknown {
    switch (ast.kind) {
      case 'StringValue': case 'BooleanValue': return ast.value;
      case 'IntValue': case 'FloatValue': return Number(ast.value);
      case 'ListValue': return (ast.values ?? []).map((v) => lit(v as never));
      case 'ObjectValue': return Object.fromEntries((ast.fields ?? []).map((f) => [f.name.value, lit(f.value as never)]));
      default: return null;
    }
  },
};

/** Builds the tenant schema from a metadata snapshot. Cached by the caller per (tenant, metadata version). */
export function buildTenantSchema(snapshot: MetadataSnapshot, backend: GqlBackend) {
  const objects = snapshot.objects.filter((o) => o.isActive);
  const names = namesFor(objects);
  const sdl: string[] = [
    'scalar JSON',
    'type PageInfo { endCursor: String hasNextPage: Boolean! }',
  ];
  const query: string[] = [];
  const mutation: string[] = [];
  const Query: Record<string, Resolver> = {};
  const Mutation: Record<string, Resolver> = {};
  const typeResolvers: Record<string, Record<string, Resolver>> = {};

  const withFormulas = async (c: GqlContext, o: ObjectMeta, rows: Row[]): Promise<Row[]> => {
    if (!o.fields.some((f) => f.isActive && f.type === 'FORMULA') || !rows.length) return rows;
    const vals = await backend.formulaValues(c.ctx, o.apiName, rows.map((r) => String(r.id)));
    return rows.map((r) => ({ ...r, ...(vals[String(r.id)] ?? {}) }));
  };

  for (const o of objects) {
    const n = names.get(o.apiName)!;
    const fieldLines: string[] = ['id: ID!'];
    const rel: Record<string, Resolver> = {};
    for (const f of o.fields) {
      if (!f.isActive || f.apiName === 'id' || !/^[_A-Za-z][_0-9A-Za-z]*$/.test(f.apiName)) continue;
      fieldLines.push(`${f.apiName}: ${gqlTypeOf(f)}`);
      // `companyId` also gets a navigable `company` field
      const target = f.relation?.targetObject ? names.get(f.relation.targetObject) : undefined;
      if (f.type === 'RELATION' && target && f.apiName.endsWith('Id')) {
        const alias = f.apiName.slice(0, -2);
        if (alias && !o.fields.some((x) => x.apiName === alias)) {
          fieldLines.push(`${alias}: ${target.type}`);
          rel[alias] = (src, _a, c) => {
            const id = (src as Row)[f.apiName];
            return id ? guard(() => backend.get(c.ctx, f.relation!.targetObject!, String(id))) : null;
          };
        }
      }
    }
    sdl.push(`type ${n.type} { ${fieldLines.join(' ')} }`);
    sdl.push(`type ${n.type}Edge { cursor: String! node: ${n.type}! }`);
    sdl.push(`type ${n.type}Connection { edges: [${n.type}Edge!]! pageInfo: PageInfo! totalCount: Int! }`);
    if (Object.keys(rel).length) typeResolvers[n.type] = rel;

    const cap = pascal(n.one);
    const capMany = pascal(n.many);
    const ids = '[ID!]!';
    query.push(`${n.one}(id: ID!, withDeleted: Boolean): ${n.type}`);
    query.push(`${n.many}(filter: JSON, sort: JSON, first: Int, after: String, withDeleted: Boolean): ${n.type}Connection!`);
    query.push(`${n.many}Aggregate(filter: JSON, groupBy: JSON, aggregates: JSON, withDeleted: Boolean): JSON`);
    mutation.push(
      `create${cap}(data: JSON!): ${n.type}!`,
      `create${capMany}(data: [JSON!]!): [${n.type}!]!`,
      `update${cap}(id: ID!, data: JSON!): ${n.type}!`,
      `update${capMany}(ids: ${ids}, data: JSON!): [${n.type}!]!`,
      `delete${cap}(id: ID!, hard: Boolean): Boolean!`,
      `delete${capMany}(ids: ${ids}, hard: Boolean): Boolean!`,
      `restore${cap}(id: ID!): ${n.type}!`,
      `restore${capMany}(ids: ${ids}): [${n.type}!]!`,
      `merge${cap}(survivorId: ID!, mergeIds: ${ids}, fieldPriority: JSON): JSON`,
    );

    Query[n.one] = (_s, a, c) =>
      guard(async () => {
        const r = await backend.get(c.ctx, o.apiName, String(a.id), a.withDeleted === true);
        return r ? (await withFormulas(c, o, [r]))[0] : null;
      });
    Query[n.many] = (_s, a, c) =>
      guard(async () => {
        const res = await backend.list(c.ctx, o.apiName, {
          filter: a.filter, sort: a.sort, cursor: a.after as string | undefined, limit: a.first as number | undefined, withDeleted: a.withDeleted as boolean | undefined,
        });
        const nodes = await withFormulas(c, o, res.data);
        return {
          edges: nodes.map((node) => ({ node, cursor: res.pageInfo.endCursor ?? '' })),
          pageInfo: res.pageInfo,
          totalCount: res.totalCount,
        };
      });
    Query[`${n.many}Aggregate`] = (_s, a, c) => guard(() => backend.aggregate(c.ctx, o.apiName, a));

    Mutation[`create${cap}`] = (_s, a, c) => guard(async () => (await backend.create(c.ctx, o.apiName, [a.data as Row]))[0]);
    Mutation[`create${capMany}`] = (_s, a, c) => guard(() => backend.create(c.ctx, o.apiName, a.data as Row[]));
    Mutation[`update${cap}`] = (_s, a, c) => guard(async () => (await backend.update(c.ctx, o.apiName, [String(a.id)], a.data as Row))[0]);
    Mutation[`update${capMany}`] = (_s, a, c) => guard(() => backend.update(c.ctx, o.apiName, a.ids as string[], a.data as Row));
    Mutation[`delete${cap}`] = (_s, a, c) => guard(async () => (await backend.remove(c.ctx, o.apiName, [String(a.id)], a.hard === true), true));
    Mutation[`delete${capMany}`] = (_s, a, c) => guard(async () => (await backend.remove(c.ctx, o.apiName, a.ids as string[], a.hard === true), true));
    Mutation[`restore${cap}`] = (_s, a, c) => guard(async () => (await backend.restore(c.ctx, o.apiName, [String(a.id)]))[0]);
    Mutation[`restore${capMany}`] = (_s, a, c) => guard(() => backend.restore(c.ctx, o.apiName, a.ids as string[]));
    Mutation[`merge${cap}`] = (_s, a, c) =>
      guard(() => backend.merge(c.ctx, o.apiName, a as { survivorId: string; mergeIds: string[]; fieldPriority?: Record<string, string> }));
  }

  if (!query.length) query.push('_empty: Boolean');
  if (!mutation.length) mutation.push('_empty: Boolean');
  sdl.push(`type Query { ${query.join('\n')} }`, `type Mutation { ${mutation.join('\n')} }`);

  return createSchema<GqlContext>({
    typeDefs: sdl.join('\n'),
    resolvers: { JSON: JSON_SCALAR as never, Query: Query as never, Mutation: Mutation as never, ...(typeResolvers as Record<string, never>) },
  });
}
