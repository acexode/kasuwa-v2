import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { unzipSync, strFromU8 } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from './helpers/app';
import { csvCell } from '../src/modules/metadata-advanced/export.service';
import { formatAutoNumber } from '../src/modules/metadata-advanced/auto-number.service';
import { disallowedValues } from '../src/modules/metadata-advanced/record-types.service';
import { localeChain } from '../src/modules/metadata-advanced/translations.service';

let app: NestExpressApplication;
let t: TestTenant;
let other: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
let objectId: string;
let statusFieldId: string;

const put = (who: TestTenant, path: string, body: object) =>
  request(app.getHttpServer()).put(`/api/v1${path}`).set('Authorization', `Bearer ${who.token}`).set('X-Kasuwa-Tenant', who.slug).send(body);

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  other = await signup(app);
  A = api(app, t.token, t.slug);
  B = api(app, other.token, other.slug);
  const o = await A.post('/metadata/objects', { apiName: 'caseFile', labelSingular: 'Case', labelPlural: 'Cases' });
  objectId = o.body.data.id;
  const f = await A.post(`/metadata/objects/${objectId}/fields`, {
    apiName: 'status', label: 'Status', type: 'SELECT',
    options: [{ value: 'NEW', label: 'New', color: 'blue' }, { value: 'OPEN', label: 'Open' }, { value: 'CLOSED', label: 'Closed' }],
  });
  statusFieldId = f.body.data.id;
  await A.post(`/metadata/objects/${objectId}/fields`, {
    apiName: 'tags', label: 'Tags', type: 'MULTI_SELECT', options: [{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }],
  });
});
afterAll(async () => {
  await app.close();
});

describe('helpers', () => {
  it('csv cells are quoted and neutralise formulas', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
    expect(csvCell(null)).toBe('');
  });
  it('formats auto numbers, locale fallbacks, picklist checks', () => {
    expect(formatAutoNumber({ prefix: 'INV-', padding: 5, start: 1000 }, 3)).toBe('INV-01002');
    expect(localeChain('fr-CA')).toEqual(['fr-CA', 'fr']);
    expect(disallowedValues({ status: ['NEW'] }, { status: 'OPEN' })).toEqual([{ field: 'status', value: 'OPEN' }]);
    expect(disallowedValues({ tags: ['A'] }, { tags: ['A', 'B'] })).toEqual([{ field: 'tags', value: 'B' }]);
  });
});

describe('option management', () => {
  it('adds, recolours, reorders and renames (re-keying remaps stored data)', async () => {
    expect((await A.post(`/metadata/fields/${statusFieldId}/options`, { value: 'HOLD', label: 'On hold', color: 'amber' })).status).toBe(201);
    expect((await A.post(`/metadata/fields/${statusFieldId}/options`, { value: 'HOLD', label: 'dup' })).status).toBe(409);
    const rec = await A.post('/records/caseFile', { name: 'c1', status: 'OPEN', tags: ['A', 'B'] });
    expect(rec.status).toBe(201);

    const recolour = await A.patch(`/metadata/fields/${statusFieldId}/options/NEW`, { color: 'green', label: 'Fresh' });
    expect(recolour.body.data.options.find((o: { value: string }) => o.value === 'NEW')).toMatchObject({ color: 'green', label: 'Fresh' });

    const rename = await A.patch(`/metadata/fields/${statusFieldId}/options/OPEN`, { newValue: 'IN_PROGRESS' });
    expect(rename.body.data.remapped).toBe(1);
    expect((await A.get(`/records/caseFile/${rec.body.data.id}`)).body.data.status).toBe('IN_PROGRESS');

    const order = ['CLOSED', 'IN_PROGRESS', 'NEW', 'HOLD'];
    const re = await put(t, `/metadata/fields/${statusFieldId}/options-order`, { values: order });
    expect(re.body.data.map((o: { value: string }) => o.value)).toEqual(order);
    expect((await put(t, `/metadata/fields/${statusFieldId}/options-order`, { values: ['CLOSED'] })).status).toBe(400);
  });

  it('deleting an in-use option needs a remap target (or a nullable field) and remaps records', async () => {
    const rec = await A.post('/records/caseFile', { name: 'c2', status: 'HOLD' });
    const usage = await A.get(`/metadata/fields/${statusFieldId}/options/HOLD/usage`);
    expect(usage.body.data.records).toBe(1);
    const bad = await A.delete(`/metadata/fields/${statusFieldId}/options/HOLD?remapTo=NOPE`);
    expect(bad.status).toBe(400);
    const del = await A.delete(`/metadata/fields/${statusFieldId}/options/HOLD?remapTo=NEW`);
    expect(del.status).toBe(200);
    expect(del.body.data.remapped).toBe(1);
    expect((await A.get(`/records/caseFile/${rec.body.data.id}`)).body.data.status).toBe('NEW');
  });

  it('multi-select values are remapped and deduplicated', async () => {
    const tagsField = (await A.get(`/metadata/objects/${objectId}/fields`)).body.data.find((f: { apiName: string }) => f.apiName === 'tags');
    const rec = await A.post('/records/caseFile', { name: 'c3', tags: ['A', 'B'] });
    const del = await A.delete(`/metadata/fields/${tagsField.id}/options/B?remapTo=A`);
    expect(del.status).toBe(200);
    expect((await A.get(`/records/caseFile/${rec.body.data.id}`)).body.data.tags).toEqual(['A']);
  });

  it('requires DATA_MODEL and stays inside the tenant', async () => {
    const member = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    expect((await api(app, member.token, t.slug).post(`/metadata/fields/${statusFieldId}/options`, { value: 'X', label: 'X' })).status).toBe(403);
    expect((await B.post(`/metadata/fields/${statusFieldId}/options`, { value: 'X', label: 'X' })).status).toBe(404);
  });
});

describe('record types', () => {
  it('restricts picklists per type and enforces it on write', async () => {
    const bad = await A.post(`/metadata/objects/${objectId}/record-types`, { apiName: 'bad', label: 'Bad', picklistValues: { status: ['NOPE'] } });
    expect(bad.status).toBe(400);
    const rt = await A.post(`/metadata/objects/${objectId}/record-types`, {
      apiName: 'quick', label: 'Quick', isDefault: true, picklistValues: { status: ['NEW', 'CLOSED'] },
    });
    expect(rt.status).toBe(201);
    const picks = await A.get(`/metadata/objects/${objectId}/record-types/${rt.body.data.id}/picklists`);
    expect(picks.body.data.status.map((o: { value: string }) => o.value)).toEqual(['CLOSED', 'NEW']);
    expect(picks.body.data.tags.length).toBe(1); // unrestricted field keeps all its options

    const ok = await A.post('/records/caseFile', { name: 'q1', recordType: 'quick', status: 'NEW' });
    expect(ok.status).toBe(201);
    const nope = await A.post('/records/caseFile', { name: 'q2', recordType: 'quick', status: 'IN_PROGRESS' });
    expect(nope.status).toBe(422);
    expect(nope.body.errors[0].field).toBe('status');
    expect((await A.post('/records/caseFile', { name: 'q3', status: 'IN_PROGRESS' })).status).toBe(201); // no type, no restriction
    expect((await B.get(`/metadata/objects/${objectId}/record-types`)).status).toBe(404);
  });
});

describe('translations', () => {
  it('applies locale overrides (with language fallback) to object, field and option labels', async () => {
    const fields = (await A.get(`/metadata/objects/${objectId}/fields`)).body.data as { id: string; apiName: string }[];
    const status = fields.find((f) => f.apiName === 'status')!;
    const saved = await put(t, '/metadata/translations', {
      locale: 'fr',
      entries: [
        { entityType: 'object', entityId: objectId, key: 'labelSingular', value: 'Dossier' },
        { entityType: 'field', entityId: status.id, key: 'label', value: 'Statut' },
        { entityType: 'option', entityId: `${status.id}:NEW`, key: 'label', value: 'Nouveau' },
      ],
    });
    expect(saved.body.data.saved).toBe(3);
    const fr = await A.get('/metadata/localized-objects?locale=fr-CA');
    const o = fr.body.data.find((x: { apiName: string }) => x.apiName === 'caseFile');
    expect(o.labelSingular).toBe('Dossier');
    expect(o.labelPlural).toBe('Cases'); // untranslated text falls back
    const f = o.fields.find((x: { apiName: string }) => x.apiName === 'status');
    expect(f.label).toBe('Statut');
    expect(f.options.find((x: { value: string }) => x.value === 'NEW').label).toBe('Nouveau');
    const en = await A.get('/metadata/localized-objects?locale=en');
    expect(en.body.data.find((x: { apiName: string }) => x.apiName === 'caseFile').labelSingular).toBe('Case');
    expect((await B.get('/metadata/translations')).body.data).toEqual([]);
    expect((await put(t, '/metadata/translations', { locale: 'not a locale', entries: [{ entityType: 'object', entityId: 'x', key: 'k', value: 'v' }] })).status).toBe(400);
  });
});

describe('many-to-many', () => {
  it('creates a junction, links, lists and unlinks', async () => {
    const m = await A.post('/metadata/many-to-many', { source: 'person', target: 'company', junction: 'personCompanyLink' });
    expect(m.status).toBe(201);
    expect(m.body.data).toMatchObject({ sourceField: 'personId', targetField: 'companyId' });
    expect((await A.get('/metadata/many-to-many')).body.data).toHaveLength(1);

    const p = (await A.post('/records/person', { name: { firstName: 'A', lastName: 'B' } })).body.data.id;
    const c1 = (await A.post('/records/company', { name: 'C1' })).body.data.id;
    const c2 = (await A.post('/records/company', { name: 'C2' })).body.data.id;
    expect((await A.post(`/records/person/${p}/links/personCompanyLink/${c1}`)).status).toBe(200);
    expect((await A.post(`/records/person/${p}/links/personCompanyLink/${c2}`)).status).toBe(200);
    expect((await A.post(`/records/person/${p}/links/personCompanyLink/${c2}`)).status).toBe(409);
    const names = (await A.get(`/records/person/${p}/links/personCompanyLink`)).body.data.map((r: { name: string }) => r.name).sort();
    expect(names).toEqual(['C1', 'C2']);
    // from the other side
    expect((await A.get(`/records/company/${c1}/links/personCompanyLink`)).body.data).toHaveLength(1);
    expect((await A.delete(`/records/person/${p}/links/personCompanyLink/${c1}`)).status).toBe(204);
    expect((await A.get(`/records/person/${p}/links/personCompanyLink`)).body.data).toHaveLength(1);
    expect((await B.get('/metadata/many-to-many')).body.data).toEqual([]);
  });
});

describe('auto-number, reference data and export', () => {
  it('assigns sequential numbers after create', async () => {
    const f = await A.post(`/metadata/objects/${objectId}/auto-number-fields`, { apiName: 'caseNo', label: 'Case no', prefix: 'CS-', padding: 4 });
    expect(f.status).toBe(201);
    const ids: string[] = [];
    for (const n of ['n1', 'n2', 'n3']) ids.push((await A.post('/records/caseFile', { name: n })).body.data.id);
    await drainEvents(app);
    const nos = [];
    for (const id of ids) nos.push((await A.get(`/records/caseFile/${id}`)).body.data.caseNo);
    // earlier records in this tenant also get numbers when their queued events drain, so assert order not absolute values
    const n = nos.map((x: string) => Number(x.slice(3))) as [number, number, number];
    expect(nos.every((x: string) => /^CS-\d{4}$/.test(x))).toBe(true);
    expect(n[1]).toBe(n[0] + 1);
    expect(n[2]).toBe(n[1] + 1);
    await drainEvents(app); // replay must not consume numbers
    expect((await A.get(`/records/caseFile/${ids[0]}`)).body.data.caseNo).toBe(nos[0]);
  });

  it('serves NG states and LGAs', async () => {
    const states = (await A.get('/reference/ng-locations')).body.data as string[];
    expect(states).toContain('Lagos');
    expect(states).toHaveLength(37);
    expect((await A.get('/reference/ng-locations?state=Lagos')).body.data).toContain('Ikeja');
  });

  it('exports a ZIP of CSVs with a manifest, honouring permissions', async () => {
    await A.post('/records/company', { name: 'Exported, Inc.' });
    const res = await request(app.getHttpServer())
      .get('/api/v1/exports/workspace.zip')
      .set('Authorization', `Bearer ${t.token}`)
      .set('X-Kasuwa-Tenant', t.slug)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    const files = unzipSync(new Uint8Array(res.body as Buffer));
    const manifest = JSON.parse(strFromU8(files['manifest.json']!));
    expect(manifest.objects.map((o: { apiName: string }) => o.apiName)).toContain('company');
    expect(strFromU8(files['company.csv']!)).toContain('"Exported, Inc."');
    const member = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    expect((await api(app, member.token, t.slug).get('/exports/workspace.zip')).status).toBe(403);
    expect(Object.keys(files)).not.toContain('manifest.json.bak');
  });
});
