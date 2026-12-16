import { describe, expect, it } from 'vitest';
import { systemContext } from '../../../core/request-context/request-context';
import { demoObjects, MemoryGateway } from '../../common/memory-gateway';
import type { CreateManyResult, ObjectMeta, RecordsGateway } from '../../common/records-gateway';
import { runImport, type ColumnMapping } from '../import-engine';
import { preflightWarnings } from './preflight';
import { extractEmails } from './suppression-extract';
import { applyZohoPreset, listPresets, ZOHO_PRESETS } from './zoho-presets';

const ctx = systemContext('00000000-0000-0000-0000-000000000001');
const f = (apiName: string, type: ObjectMeta['fields'][number]['type'], extra: Partial<ObjectMeta['fields'][number]> = {}) => ({ id: apiName, apiName, label: apiName, type, ...extra });
const personObj: ObjectMeta = { id: 'p', apiName: 'person', labelSingular: 'Contact', labelPlural: 'Contacts', duplicateCriteria: [['emails.primaryEmail']], fields: [f('name', 'FULL_NAME'), f('emails', 'EMAILS'), f('phones', 'PHONES'), f('jobTitle', 'TEXT'), f('companyId', 'RELATION', { relation: { targetObject: 'company' } })] };

describe('zoho presets', () => {
  it('marks every column unverified or help-docs, never silently verified', () => {
    for (const p of ZOHO_PRESETS) for (const c of p.columns) expect(['unverified', 'help-docs']).toContain(c.verification);
    expect(listPresets('person').map((p) => p.id)).toEqual(['zoho-crm-contacts', 'zoho-campaigns-contacts']);
  });
  it('maps headers regardless of case/underscores, reports unmatched headers and missing Kasuwa fields', () => {
    const r = applyZohoPreset('zoho-crm-contacts', ['first_name', 'LAST NAME', 'Email', 'Mobile', 'Account Name', 'Favourite Colour', 'Mailing City'], personObj);
    expect(r.mapping.map((m) => m.target)).toEqual(['name.firstName', 'name.lastName', 'emails.primaryEmail', 'phones.primaryPhoneNumber', 'companyId', null, null]);
    expect(r.unmatchedHeaders).toEqual(['Favourite Colour', 'Mailing City']);
    expect(r.missingTargets).toContain('address.street1'); // the demo object has no address field
    expect(r.allUnverified).toBe(true);
  });
  it('prefers Phone over Mobile when both are present', () => {
    const r = applyZohoPreset('zoho-crm-contacts', ['Mobile', 'Phone'], personObj);
    expect(r.mapping.map((m) => m.target)).toEqual([null, 'phones.primaryPhoneNumber']);
  });
});

describe('suppression extraction', () => {
  it('finds the email column by name, normalises, dedupes and counts invalid rows', () => {
    const ex = extractEmails('unsubscribed', ['Contact Email', 'Unsubscribed Time'], [['A@X.com ', 't'], ['a@x.com', 't'], ['bad', 't'], ['b@y.org', 't']]);
    expect(ex.rows.map((r) => r.email)).toEqual(['a@x.com', 'b@y.org']);
    expect(ex).toMatchObject({ total: 4, invalid: 1, duplicates: 1, emailColumn: 0 });
  });
  it('falls back to a column that looks like emails', () => {
    const ex = extractEmails('hard_bounce', ['Who', 'Why'], [['ada@x.com', 'mailbox full']]);
    expect(ex.rows).toHaveLength(1);
  });
  it('keeps only opted-out rows for a CRM contact export', () => {
    const ex = extractEmails('crm_opt_out', ['Email', 'Email Opt Out'], [['a@x.com', 'true'], ['b@x.com', 'false'], ['c@x.com', 'Yes']]);
    expect(ex.rows.map((r) => r.email)).toEqual(['a@x.com', 'c@x.com']);
    expect(ex.notOptedOut).toBe(1);
  });
  it('reports a problem instead of guessing when nothing looks like an email column', () => {
    expect(extractEmails('unsubscribed', ['a'], [['x']]).problem).toMatch(/No email column/);
    expect(extractEmails('crm_opt_out', ['Email'], [['a@x.com']]).problem).toMatch(/Opt Out/);
  });
  it('carries names for mailing-list members', () => {
    const ex = extractEmails('mailing_list', ['First Name', 'Last Name', 'Email'], [['Ada', 'Obi', 'ada@x.com']]);
    expect(ex.rows[0]).toEqual({ email: 'ada@x.com', firstName: 'Ada', lastName: 'Obi' });
  });
});

describe('preflight', () => {
  const base = { object: 'person', targets: ['name.firstName', 'emails.primaryEmail'], headers: ['First Name', 'Email'], importedKinds: [] as string[], existingSuppressions: 0 };
  it('blocks (high) when contacts with email are imported and no opt-out data came over', () => {
    expect(preflightWarnings(base).map((w) => [w.code, w.severity])).toEqual([['NO_SUPPRESSION_DATA', 'high']]);
  });
  it('is quiet once unsubscribed data is loaded, and for objects without email', () => {
    expect(preflightWarnings({ ...base, importedKinds: ['unsubscribed'] })).toEqual([]);
    expect(preflightWarnings({ ...base, object: 'company', targets: ['name'] })).toEqual([]);
  });
  it('asks for the unsubscribed list when only bounces were loaded', () => {
    expect(preflightWarnings({ ...base, importedKinds: ['hard_bounce'] })[0]!.code).toBe('NO_UNSUBSCRIBE_DATA');
  });
  it('flags an opt-out column that nothing reads', () => {
    const w = preflightWarnings({ ...base, headers: ['Email', 'Email Opt Out'], importedKinds: ['unsubscribed'] });
    expect(w.map((x) => x.code)).toEqual(['OPT_OUT_COLUMN_UNMAPPED']);
  });
});

describe('bulk import path', () => {
  const mapping: ColumnMapping[] = [{ column: 0, target: 'name.firstName' }, { column: 1, target: 'emails.primaryEmail' }];
  const mk = () => {
    const gw = new MemoryGateway(demoObjects());
    const calls = { many: 0, single: 0 };
    const orig = gw.create.bind(gw);
    gw.create = async (...a) => (calls.single++, orig(...a));
    const gateway: RecordsGateway = gw;
    gateway.createMany = async (c, o, rows): Promise<CreateManyResult[]> => {
      calls.many++;
      const out: CreateManyResult[] = [];
      for (const r of rows) out.push(String((r.emails as { primaryEmail: string }).primaryEmail).startsWith('boom') ? { ok: false, error: 'boom' } : { ok: true, record: await orig(c, o, r) });
      return out;
    };
    return { gw, calls };
  };
  const rows = (cells: string[][]) => (async function* () { let n = 0; yield { rowNumber: ++n, cells: ['F', 'E'] }; for (const c of cells) yield { rowNumber: ++n, cells: c }; })();
  const run = (gw: MemoryGateway, cells: string[][], dedup: 'create' | 'skip' | 'update', rejects: { message: string }[] = []) =>
    runImport({ rows: rows(cells), headerRow: 1, mapping, object: demoObjects()[0]!, gateway: gw, ctx, options: { dedup, matchOn: ['emails.primaryEmail'] }, onReject: async (e) => void rejects.push(...e) });

  it('writes a batch with one bulk call and rejects only the failing row', async () => {
    const { gw, calls } = mk();
    const rejects: { message: string }[] = [];
    const c = await run(gw, [['A', 'a@x.com'], ['B', 'boom@x.com'], ['C', 'c@x.com']], 'create', rejects);
    expect(calls).toEqual({ many: 1, single: 0 }); // the engine used the bulk path, not per-row create
    expect(c).toMatchObject({ created: 2, errors: 1 });
    expect(rejects[0]!.message).toBe('boom');
  });
  it('treats a duplicate of a row created earlier in the same batch as a skip, or as an update in update mode', async () => {
    const a = mk();
    expect(await run(a.gw, [['A', 'a@x.com'], ['A2', 'A@x.com']], 'skip')).toMatchObject({ created: 1, skipped: 1 });
    const b = mk();
    const c = await run(b.gw, [['A', 'a@x.com'], ['A2', 'A@x.com']], 'update');
    expect(c).toMatchObject({ created: 1, updated: 1 });
    expect((b.gw.tables.get('person')![0]!.name as { firstName: string }).firstName).toBe('A2');
  });
});

describe('auto-mapping synonyms', () => {
  it('maps Company to the account relation when the object has one, and leaves Created on alone (system field)', async () => {
    const { autoMap } = await import('../import-engine');
    expect(autoMap(['Company', 'Created on', 'Email'], personObj).map((m) => m.target)).toEqual(['companyId', null, 'emails.primaryEmail']);
    expect(autoMap(['Company'], { ...personObj, fields: personObj.fields.filter((f) => f.apiName !== 'companyId') }).map((m) => m.target)).toEqual([null]);
  });
});
