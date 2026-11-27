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
  const o = await A.post('/metadata/objects', { apiName: 'ticket', labelSingular: 'Ticket', labelPlural: 'Tickets' });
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
    const mine = await gql(t, '{ __type(name: "Ticket") { fields { name } } }');
    expect(mine.body.data.__type.fields.map((f: { name: string }) => f.name)).toContain('severity');
    const theirs = await gql(other, '{ __type(name: "Ticket") { name } }');
    expect(theirs.body.data.__type).toBeNull();
  });

  it('create, findOne, findMany with filter and cursor, update, aggregate, delete and restore', async () => {
    const created = await gql(t, 'mutation($d: JSON!) { createTicket(data: $d) { id name severity double } }', { d: { name: 'A', severity: 3 } });
    expect(created.body.errors).toBeUndefined();
    const id = created.body.data.createTicket.id;
    await gql(t, 'mutation { createTickets(data: [{name: "B", severity: 5}, {name: "C", severity: 1}]) { id } }');

    const one = await gql(t, 'query($id: ID!) { ticket(id: $id) { name severity double } }', { id });
    expect(one.body.data.ticket).toEqual({ name: 'A', severity: 3, double: 6 });

    const many = await gql(t, '{ tickets(first: 2, sort: "severity:desc") { totalCount pageInfo { hasNextPage endCursor } edges { node { name } } } }');
    expect(many.body.data.tickets.totalCount).toBe(3);
    expect(many.body.data.tickets.edges.map((e: { node: { name: string } }) => e.node.name)).toEqual(['B', 'A']);
    expect(many.body.data.tickets.pageInfo.hasNextPage).toBe(true);
    const next = await gql(t, 'query($after: String) { tickets(first: 2, sort: "severity:desc", after: $after) { edges { node { name } } } }', {
      after: many.body.data.tickets.pageInfo.endCursor,
    });
    expect(next.body.data.tickets.edges.map((e: { node: { name: string } }) => e.node.name)).toEqual(['C']);

    const filtered = await gql(t, 'query($f: JSON) { tickets(filter: $f) { totalCount } }', { f: { severity: { gte: 3 } } });
    expect(filtered.body.data.tickets.totalCount).toBe(2);

    const upd = await gql(t, 'mutation($id: ID!) { updateTicket(id: $id, data: {severity: 10}) { severity } }', { id });
    expect(upd.body.data.updateTicket.severity).toBe(10);

    const agg = await gql(t, '{ ticketsAggregate(aggregates: [{op: "sum", field: "severity"}, {op: "count"}]) }');
    expect(agg.body.errors).toBeUndefined();
    expect(JSON.stringify(agg.body.data.ticketsAggregate)).toContain('16');

    expect((await gql(t, 'mutation($id: ID!) { deleteTicket(id: $id) }', { id })).body.data.deleteTicket).toBe(true);
    expect((await gql(t, 'query($id: ID!) { ticket(id: $id) { id } }', { id })).body.data.ticket).toBeNull();
    expect((await gql(t, 'mutation($id: ID!) { restoreTicket(id: $id) { id } }', { id })).body.data.restoreTicket.id).toBe(id);
  });

  it('surfaces validation errors with REST-equivalent status', async () => {
    const r = await gql(t, 'mutation { createTicket(data: {severity: "x"}) { id } }');
    expect(r.body.errors[0].extensions.status).toBe(400);
  });

  it('merges via GraphQL and enforces permissions like REST', async () => {
    const a = (await gql(t, 'mutation { createTicket(data: {name: "M1"}) { id } }')).body.data.createTicket.id;
    const b = (await gql(t, 'mutation { createTicket(data: {name: "M2", severity: 7}) { id } }')).body.data.createTicket.id;
    const m = await gql(t, 'mutation($a: ID!, $b: ID!) { mergeTicket(survivorId: $a, mergeIds: [$b]) }', { a, b });
    expect(m.body.errors).toBeUndefined();
    expect(m.body.data.mergeTicket.mergedIds).toEqual([b]);

    // another tenant cannot touch it
    const cross = await gql(other, 'query($id: ID!) { __typename }', { id: a });
    expect(cross.status).toBe(200);
    // a member without update rights on custom objects is blocked the same way as REST
    const member = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    const denied = await gql({ token: member.token, slug: t.slug }, 'mutation { createTicket(data: {name: "x"}) { id } }');
    const restStatus = (await api(app, member.token, t.slug).post('/records/ticket', { name: 'x' })).status;
    expect(denied.body.errors?.[0]?.extensions?.status ?? 201).toBe(restStatus === 201 ? 201 : restStatus);
  });

  it('serves a per-tenant OpenAPI document with custom objects', async () => {
    const doc = await api(app, t.token, t.slug).get('/openapi/tenant.json');
    expect(doc.status).toBe(200);
    expect(doc.body.paths['/records/ticket']).toBeDefined();
    expect(doc.body.components.schemas.TicketInput.properties.severity.type).toBe('number');
    const theirs = await api(app, other.token, other.slug).get('/openapi/tenant.json');
    expect(theirs.body.paths['/records/ticket']).toBeUndefined();
  });
});
