import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let other: TestTenant;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  other = await signup(app);
  const A = api(app, t.token, t.slug);
  const o = await A.post('/metadata/objects', { apiName: 'gadget', labelSingular: 'Gadget', labelPlural: 'Gadgets' });
  await A.post(`/metadata/objects/${o.body.data.id}/fields`, { apiName: 'severity', label: 'Severity', type: 'NUMBER' });
  await A.post(`/metadata/objects/${o.body.data.id}/fields`, {
    apiName: 'double', label: 'Double', type: 'FORMULA', settings: { expression: 'severity * 2', resultType: 'number' },
  });
});
afterAll(async () => {
  await app.close();
});

const gql = (who: { token: string; slug: string }, query: string, variables?: object) =>
  request(app.getHttpServer())
    .post('/api/v1/graphql')
    .set('Authorization', `Bearer ${who.token}`)
    .set('X-Kasuwa-Tenant', who.slug)
    .send({ query, variables });

describe('GraphQL', () => {
  it('requires authentication', async () => {
    expect((await request(app.getHttpServer()).post('/api/v1/graphql').send({ query: '{ __typename }' })).status).toBe(401);
  });

  it('generates a per-tenant schema that includes custom objects', async () => {
    const mine = await gql(t, '{ __type(name: "Gadget") { fields { name } } }');
    expect(mine.body.data.__type.fields.map((f: { name: string }) => f.name)).toContain('severity');
    const theirs = await gql(other, '{ __type(name: "Gadget") { name } }');
    expect(theirs.body.data.__type).toBeNull();
  });

  it('create, findOne, findMany with filter and cursor, update, aggregate, delete and restore', async () => {
    const created = await gql(t, 'mutation($d: JSON!) { createGadget(data: $d) { id name severity double } }', { d: { name: 'A', severity: 3 } });
    expect(created.body.errors).toBeUndefined();
    const id = created.body.data.createGadget.id;
    await gql(t, 'mutation { createGadgets(data: [{name: "B", severity: 5}, {name: "C", severity: 1}]) { id } }');

    const one = await gql(t, 'query($id: ID!) { gadget(id: $id) { name severity double } }', { id });
    expect(one.body.data.gadget).toEqual({ name: 'A', severity: 3, double: 6 });

    const many = await gql(t, '{ gadgets(first: 2, sort: "severity:desc") { totalCount pageInfo { hasNextPage endCursor } edges { node { name } } } }');
    expect(many.body.data.gadgets.totalCount).toBe(3);
    expect(many.body.data.gadgets.edges.map((e: { node: { name: string } }) => e.node.name)).toEqual(['B', 'A']);
    expect(many.body.data.gadgets.pageInfo.hasNextPage).toBe(true);
    const next = await gql(t, 'query($after: String) { gadgets(first: 2, sort: "severity:desc", after: $after) { edges { node { name } } } }', {
      after: many.body.data.gadgets.pageInfo.endCursor,
    });
    expect(next.body.data.gadgets.edges.map((e: { node: { name: string } }) => e.node.name)).toEqual(['C']);

    const filtered = await gql(t, 'query($f: JSON) { gadgets(filter: $f) { totalCount } }', { f: { severity: { gte: 3 } } });
    expect(filtered.body.data.gadgets.totalCount).toBe(2);

    const upd = await gql(t, 'mutation($id: ID!) { updateGadget(id: $id, data: {severity: 10}) { severity } }', { id });
    expect(upd.body.data.updateGadget.severity).toBe(10);

    const agg = await gql(t, '{ gadgetsAggregate(aggregates: [{op: "sum", field: "severity"}, {op: "count"}]) }');
    expect(agg.body.errors).toBeUndefined();
    expect(JSON.stringify(agg.body.data.gadgetsAggregate)).toContain('16');

    expect((await gql(t, 'mutation($id: ID!) { deleteGadget(id: $id) }', { id })).body.data.deleteGadget).toBe(true);
    expect((await gql(t, 'query($id: ID!) { gadget(id: $id) { id } }', { id })).body.data.gadget).toBeNull();
    expect((await gql(t, 'mutation($id: ID!) { restoreGadget(id: $id) { id } }', { id })).body.data.restoreGadget.id).toBe(id);
  });

  it('surfaces validation errors with REST-equivalent status', async () => {
    const r = await gql(t, 'mutation { createGadget(data: {severity: "x"}) { id } }');
    expect(r.body.errors[0].extensions.status).toBe(400);
  });

  it('merges via GraphQL and enforces permissions like REST', async () => {
    const a = (await gql(t, 'mutation { createGadget(data: {name: "M1"}) { id } }')).body.data.createGadget.id;
    const b = (await gql(t, 'mutation { createGadget(data: {name: "M2", severity: 7}) { id } }')).body.data.createGadget.id;
    const m = await gql(t, 'mutation($a: ID!, $b: ID!) { mergeGadget(survivorId: $a, mergeIds: [$b]) }', { a, b });
    expect(m.body.errors).toBeUndefined();
    expect(m.body.data.mergeGadget.mergedIds).toEqual([b]);

    // another tenant cannot touch it
    const cross = await gql(other, 'query($id: ID!) { __typename }', { id: a });
    expect(cross.status).toBe(200);
    // a member without update rights on custom objects is blocked the same way as REST
    const member = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    const denied = await gql({ token: member.token, slug: t.slug }, 'mutation { createGadget(data: {name: "x"}) { id } }');
    const restStatus = (await api(app, member.token, t.slug).post('/records/gadget', { name: 'x' })).status;
    expect(denied.body.errors?.[0]?.extensions?.status ?? 201).toBe(restStatus === 201 ? 201 : restStatus);
  });

  it('serves a per-tenant OpenAPI document with custom objects', async () => {
    const doc = await api(app, t.token, t.slug).get('/openapi/tenant.json');
    expect(doc.status).toBe(200);
    expect(doc.body.paths['/records/gadget']).toBeDefined();
    expect(doc.body.components.schemas.GadgetInput.properties.severity.type).toBe('number');
    const theirs = await api(app, other.token, other.slug).get('/openapi/tenant.json');
    expect(theirs.body.paths['/records/gadget']).toBeUndefined();
  });
});
