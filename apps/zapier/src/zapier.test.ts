import { describe, expect, it } from 'vitest';
import { app } from './app';
import { buildRecordBody, flattenRecord, inputFieldsFor, type ObjectMeta } from './fields';
import type { Bundle, Z } from './client';

const personMeta: ObjectMeta = {
  apiName: 'person', labelSingular: 'Person', labelPlural: 'People', isActive: true,
  fields: [
    { apiName: 'id', label: 'Id', type: 'UUID', isSystem: true, isNullable: false, isActive: true },
    { apiName: 'createdBy', label: 'Created by', type: 'ACTOR', isSystem: true, isNullable: false, isActive: true },
    { apiName: 'name', label: 'Name', type: 'FULL_NAME', isSystem: false, isNullable: false, isActive: true },
    { apiName: 'emails', label: 'Emails', type: 'EMAILS', isSystem: false, isNullable: true, isActive: true },
    { apiName: 'city', label: 'City', type: 'TEXT', isSystem: false, isNullable: true, isActive: true },
    { apiName: 'score', label: 'Score', type: 'NUMBER', isSystem: false, isNullable: true, isActive: true, settings: { kind: 'int' } },
    { apiName: 'vip', label: 'VIP', type: 'BOOLEAN', isSystem: false, isNullable: true, isActive: true },
    { apiName: 'since', label: 'Since', type: 'DATE', isSystem: false, isNullable: true, isActive: true },
    { apiName: 'stage', label: 'Stage', type: 'SELECT', isSystem: false, isNullable: true, isActive: true, options: [{ value: 'NEW', label: 'New' }, { value: 'WON', label: 'Won' }] },
    { apiName: 'tags', label: 'Tags', type: 'MULTI_SELECT', isSystem: false, isNullable: true, isActive: true, options: [{ value: 'a', label: 'A' }] },
    { apiName: 'budget', label: 'Budget', type: 'CURRENCY', isSystem: false, isNullable: true, isActive: true },
    { apiName: 'companyId', label: 'Company', type: 'RELATION', isSystem: false, isNullable: true, isActive: true },
    { apiName: 'notes', label: 'Notes', type: 'RICH_TEXT', isSystem: false, isNullable: true, isActive: true },
    { apiName: 'old', label: 'Old', type: 'TEXT', isSystem: false, isNullable: true, isActive: false },
  ],
};

const bundle = <I>(inputData: I, extra: Partial<Bundle<I>> = {}): Bundle<I> => ({ authData: { apiKey: 'kas_key', tenant: 'acme', baseUrl: 'https://api.test' }, inputData, ...extra });

type Req = { url: string; method?: string; headers?: Record<string, string>; params?: Record<string, unknown>; body?: unknown };
function fakeZ(routes: Record<string, (r: Req) => unknown>) {
  const calls: Req[] = [];
  const z = {
    request: async (r: Req) => {
      calls.push(r);
      const key = `${r.method ?? 'GET'} ${new URL(r.url).pathname.replace('/api/v1', '')}`;
      const h = routes[key];
      if (!h) throw new Error(`unexpected request ${key}`);
      return { status: 200, data: h(r) };
    },
    errors: { Error, HaltedError: class extends Error {} },
  } as unknown as Z;
  return { z, calls };
}
const metaRoute = { 'GET /metadata/objects': () => ({ data: [personMeta] }) };

describe('field mapping', () => {
  it('exposes writable fields only, composites as sub-fields, dropdowns with choices', () => {
    const f = inputFieldsFor(personMeta, 'create');
    const keys = f.map((x) => x.key);
    expect(keys).toEqual(expect.arrayContaining(['name__firstName', 'name__lastName', 'emails__primaryEmail', 'city', 'score', 'vip', 'since', 'stage', 'tags', 'budget__amount', 'budget__currencyCode', 'companyId']));
    expect(keys).not.toContain('id');
    expect(keys.some((k) => k.startsWith('createdBy') || k === 'notes' || k === 'old')).toBe(false);
    expect(f.find((x) => x.key === 'name__firstName')?.required).toBe(true);
    expect(f.find((x) => x.key === 'name__lastName')?.required).toBe(false);
    expect(f.find((x) => x.key === 'stage')?.choices).toEqual({ NEW: 'New', WON: 'Won' });
    expect(f.find((x) => x.key === 'tags')?.list).toBe(true);
    expect(f.find((x) => x.key === 'score')?.type).toBe('integer');
    expect(inputFieldsFor(personMeta, 'update').some((x) => x.required)).toBe(false);
  });

  it('builds API bodies from flat input and drops blanks', () => {
    const body = buildRecordBody(personMeta, {
      name__firstName: 'Ngozi', name__lastName: 'Eze', emails__primaryEmail: 'n@e.ng', city: '', score: '7', vip: 'true', since: '2026-11-01T12:00:00Z',
      stage: 'WON', tags: 'a, b', budget__amount: '1500.50', budget__currencyCode: 'ngn', ignored: 'x',
    });
    expect(body).toEqual({
      name: { firstName: 'Ngozi', lastName: 'Eze' }, emails: { primaryEmail: 'n@e.ng', additionalEmails: [] }, score: 7, vip: true, since: '2026-11-01',
      stage: 'WON', tags: ['a', 'b'], budget: { amountMinor: '150050', currencyCode: 'NGN' },
    });
    expect(() => buildRecordBody(personMeta, { budget__amount: 'abc' })).toThrow(/amount/);
  });

  it('flattens records for Zapier', () => {
    const flat = flattenRecord(personMeta, { id: 'x', name: { firstName: 'A', lastName: 'B' }, budget: { amountMinor: '250', currencyCode: 'NGN' }, score: 3, tags: ['a'] });
    expect(flat).toMatchObject({ id: 'x', name__firstName: 'A', name__lastName: 'B', budget__amount: 2.5, budget__currencyCode: 'NGN', score: 3, tags: ['a'] });
  });
});

describe('app definition', () => {
  it('declares auth, a record REST hook, create/update/delete actions and a search', () => {
    expect(app.authentication.type).toBe('custom');
    expect(app.triggers.record.operation.type).toBe('hook');
    expect(Object.keys(app.creates)).toEqual(['create_record', 'update_record', 'delete_record']);
    expect(Object.keys(app.searches)).toEqual(['find_record']);
    expect(app.triggers.objects.display.hidden).toBe(true);
  });

  it('authenticates with a call that carries the key and tenant', async () => {
    const { z, calls } = fakeZ(metaRoute);
    await app.authentication.test(z, bundle({}));
    expect(calls[0]).toMatchObject({ url: 'https://api.test/api/v1/metadata/objects', headers: { Authorization: 'Bearer kas_key', 'X-Kasuwa-Tenant': 'acme' } });
    const req = app.beforeRequest[0]!({ headers: {} }, z, bundle({}));
    expect(req.headers['X-Kasuwa-Tenant']).toBe('acme');
  });
});

describe('record trigger', () => {
  it('subscribes and unsubscribes through hooks', async () => {
    const { z, calls } = fakeZ({ 'POST /apps/hooks': () => ({ data: { id: 'h1' } }), 'DELETE /apps/hooks/h1': () => ({}) });
    const b = bundle({ object: 'person', event: 'created' as const }, { targetUrl: 'https://hooks.zapier.com/abc' });
    expect(await app.triggers.record.operation.performSubscribe(z, b)).toEqual({ id: 'h1' });
    expect(calls[0]!.body).toEqual({ targetUrl: 'https://hooks.zapier.com/abc', event: 'record.created', object: 'person', source: 'zapier' });
    await app.triggers.record.operation.performUnsubscribe(z, { ...b, subscribeData: { id: 'h1' } });
    expect(calls[1]).toMatchObject({ method: 'DELETE' });
  });

  it('parses webhook payloads into flat records and lists samples', async () => {
    const parsed = app.triggers.record.operation.parsePayload({} as Z, {
      ...bundle({ object: 'person' }),
      cleanedRequest: { type: 'record.updated', object: 'person', recordId: 'r1', createdAt: '2026-11-27T10:00:00Z', data: { before: { city: 'Lagos' }, after: { city: 'Abuja', score: 2 } } },
    } as never);
    expect(parsed).toEqual([{ city: 'Abuja', score: 2, id: 'r1', _event: 'record.updated', _object: 'person', _at: '2026-11-27T10:00:00Z' }]);

    const { z } = fakeZ({ ...metaRoute, 'GET /records/person': () => ({ data: [{ id: 'r1', name: { firstName: 'A', lastName: 'B' } }] }) });
    const list = await app.triggers.record.operation.performList(z, bundle({ object: 'person', event: 'created' as const }));
    expect(list[0]).toMatchObject({ id: 'r1', name__firstName: 'A', _event: 'record.created' });
  });
});

describe('actions and search', () => {
  it('creates a record with fields built from metadata', async () => {
    let sent: unknown;
    const { z } = fakeZ({ ...metaRoute, 'POST /records/person': (r) => { sent = r.body; return { data: { id: 'n1', name: { firstName: 'A', lastName: 'B' } } }; } });
    const out = await app.creates.create_record.operation.perform(z, bundle({ object: 'person', name__firstName: 'A', name__lastName: 'B' }));
    expect(sent).toEqual({ name: { firstName: 'A', lastName: 'B' } });
    expect(out).toMatchObject({ id: 'n1', name__firstName: 'A' });
  });

  it('lists dynamic fields for the chosen object', async () => {
    const { z } = fakeZ(metaRoute);
    const [, dyn] = app.creates.create_record.operation.inputFields as unknown as [unknown, (z: Z, b: Bundle) => Promise<{ key: string }[]>];
    expect((await dyn(z, bundle({ object: 'person' }))).map((f) => f.key)).toContain('name__firstName');
    expect(await dyn(z, bundle({}))).toEqual([]);
  });

  it('updates, refusing empty updates, and deletes', async () => {
    const { z, calls } = fakeZ({ ...metaRoute, 'PATCH /records/person/r1': () => ({ data: { id: 'r1', city: 'Abuja' } }), 'DELETE /records/person/r1': () => ({}) });
    expect(await app.creates.update_record.operation.perform(z, bundle({ object: 'person', id: 'r1', city: 'Abuja' }))).toMatchObject({ city: 'Abuja' });
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ city: 'Abuja' });
    await expect(app.creates.update_record.operation.perform(z, bundle({ object: 'person', id: 'r1' }))).rejects.toThrow(/Nothing to update/);
    expect(await app.creates.delete_record.operation.perform(z, bundle({ object: 'person', id: 'r1' }))).toEqual({ id: 'r1', deleted: true });
  });

  it('finds records by field value', async () => {
    let body: unknown;
    const { z } = fakeZ({ ...metaRoute, 'POST /records/person/query': (r) => { body = r.body; return { data: [{ id: 'r1', city: 'Abuja' }] }; } });
    const found = await app.searches.find_record.operation.perform(z, bundle({ object: 'person', field: 'city', value: 'Abuja' }));
    expect(body).toEqual({ filter: { city: { eq: 'Abuja' } }, limit: 5 });
    expect(found).toEqual([{ id: 'r1', city: 'Abuja' }]);
  });

  it('rejects unknown objects', async () => {
    const { z } = fakeZ(metaRoute);
    await expect(app.creates.create_record.operation.perform(z, bundle({ object: 'nope' }))).rejects.toThrow(/Unknown object/);
  });
});
