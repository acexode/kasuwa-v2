import { describe, expect, it } from 'vitest';
import { compileObjectAccess, compilePredicate, FieldResolver, RuleCompileError, RuleNode } from './compiler';

const resolver: FieldResolver = (p) =>
  ({
    owner: { expr: 'r.owner_id', kind: 'uuid' as const },
    region: { expr: "r.custom->>'region'", kind: 'text' as const },
    employees: { expr: 'r.employees', kind: 'number' as const },
    active: { expr: 'r.active', kind: 'boolean' as const },
  })[p] ?? null;

const T = '11111111-1111-4111-8111-111111111111';
const O = '22222222-2222-4222-8222-222222222222';
const R = '33333333-3333-4333-8333-333333333333';

describe('compilePredicate', () => {
  it('compiles owner = me to a context reference, not a literal', () => {
    const sql = compilePredicate({ field: 'owner', op: 'eq', ref: 'currentMember.id' }, resolver);
    expect(sql).toBe('coalesce((r.owner_id) = (select kasuwa_ctx_member_id()), false)');
  });
  it('compiles member attributes with a cast to the field kind', () => {
    expect(compilePredicate({ field: 'region', op: 'eq', ref: 'currentMember.region' }, resolver)).toContain("kasuwa_ctx_member_attr('region')");
    expect(compilePredicate({ field: 'employees', op: 'gte', ref: 'currentMember.minSize' }, resolver)).toContain('::numeric');
  });
  it('handles array refs with any()', () => {
    const sql = compilePredicate({ field: 'owner', op: 'in', ref: 'currentMember.teamIds' }, resolver)!;
    expect(sql).toContain('any(((select kasuwa_ctx_team_ids())::uuid[]))');
  });
  it('nests and/or/not', () => {
    const node: RuleNode = { or: [{ field: 'region', op: 'eq', value: 'north' }, { and: [{ field: 'employees', op: 'gt', value: 10 }, { not: { field: 'active', op: 'eq', value: false } }] }] };
    const sql = compilePredicate(node, resolver)!;
    expect(sql).toMatch(/^\(.* or \(.* and \(not .*\)\)\)$/);
  });
  it('escapes string literals', () => {
    const sql = compilePredicate({ field: 'region', op: 'eq', value: "x' or true --" }, resolver)!;
    expect(sql).toContain("'x'' or true --'");
  });
  it('escapes LIKE wildcards', () => {
    expect(compilePredicate({ field: 'region', op: 'contains', value: '50%_' }, resolver)).toContain(String.raw`'%50\%\_%'`);
  });
  it('handles empty in/nin lists', () => {
    expect(compilePredicate({ field: 'region', op: 'in', value: [] }, resolver)).toBe('false');
    expect(compilePredicate({ field: 'region', op: 'nin', value: [] }, resolver)).toBe('true');
  });
  it.each<[string, RuleNode]>([
    ['unknown field', { field: 'nope', op: 'eq', value: 1 }],
    ['bad operator', { field: 'region', op: 'drop' as never, value: 1 }],
    ['wrong literal type', { field: 'employees', op: 'eq', value: '5' }],
    ['non-uuid for uuid field', { field: 'owner', op: 'eq', value: 'abc' }],
    ['unknown ref', { field: 'owner', op: 'eq', ref: 'currentMember.id; drop table x' }],
    ['ref kind mismatch', { field: 'employees', op: 'eq', ref: 'currentMember.id' }],
    ['empty and', { and: [] }],
    ['contains with ref', { field: 'region', op: 'contains', ref: 'currentMember.region' }],
    ['ordering uuids', { field: 'owner', op: 'gt', value: T }],
  ])('rejects %s', (_n, node) => {
    expect(() => compilePredicate(node, resolver)).toThrow(RuleCompileError);
  });
  it('rejects deep nesting', () => {
    let node: RuleNode = { field: 'region', op: 'eq', value: 'a' };
    for (let i = 0; i < 12; i++) node = { not: node };
    expect(() => compilePredicate(node, resolver)).toThrow(/deeply/);
  });
  it('treats any as unrestricted', () => {
    expect(compilePredicate({ any: true }, resolver)).toBeNull();
  });
});

describe('compileObjectAccess', () => {
  const base = { tenantId: T, objectId: O, table: 'company', isPrivate: false, ownerExpr: 'r.owner_id', creatorExpr: null, paths: [], resolver };
  it('is inactive when nothing restricts the object', () => {
    expect(compileObjectAccess({ ...base, rules: [] })).toEqual({ active: false });
    expect(compileObjectAccess({ ...base, rules: [{ roleId: R, predicate: { any: true } }] })).toEqual({ active: false });
  });
  it('generates a function and three restrictive policies', () => {
    const out = compileObjectAccess({ ...base, rules: [{ roleId: R, predicate: { field: 'owner', op: 'eq', ref: 'currentMember.id' } }] });
    if (!out.active) throw new Error('expected active');
    expect(out.functionSql).toContain('create or replace function');
    expect(out.functionSql).toContain('kasuwa_share_rank');
    expect(out.functionSql).toContain('kasuwa_member_is_subordinate');
    expect(out.policySql).toHaveLength(3);
    for (const p of out.policySql) expect(p).toContain('as restrictive');
    expect(out.policySql[0]).toContain(`tenant_id <> '${T}'::uuid or`);
  });
  it('private objects grant creators and ignore role exemption without an any rule', () => {
    const out = compileObjectAccess({ ...base, isPrivate: true, creatorExpr: "r.created_by->>'memberId'", rules: [] });
    if (!out.active) throw new Error('expected active');
    expect(out.functionSql).toContain('select false or');
    expect(out.functionSql).toContain('r.owner_id = (select kasuwa_ctx_member_id())');
  });
  it('scopes custom-object policies by object_id', () => {
    const out = compileObjectAccess({ ...base, table: 'custom_record', objectColumnId: O, isPrivate: true, ownerExpr: null, rules: [] });
    if (!out.active) throw new Error('expected active');
    expect(out.policySql[0]).toContain(`object_id <> '${O}'::uuid`);
  });
  it('compiles access paths and caps hops at 3', () => {
    const hop = { fromExpr: 'r.company_id', toTable: 'company' };
    const out = compileObjectAccess({ ...base, table: 'person', rules: [], isPrivate: true, paths: [[hop]] });
    if (!out.active) throw new Error('expected active');
    expect(out.functionSql).toContain('exists (select 1 from "company" a1 where a1.id = r.company_id');
    expect(() => compileObjectAccess({ ...base, rules: [], isPrivate: true, paths: [[hop, hop, hop, hop]] })).toThrow(/1 to 3/);
  });
  it('rejects unsafe table names', () => {
    expect(() => compileObjectAccess({ ...base, table: 'x"; drop table y; --', isPrivate: true, rules: [] })).toThrow(RuleCompileError);
  });
});
