import { describe, expect, it } from 'vitest';
import { applicable, CONFIG_FORMAT, ConfigManifestSchema, diffConfig, maskRecord, viewUniversalId, workflowUniversalId, type ConfigManifest } from './config-manifest';

const uid = (n: number) => `0190a1b2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const base = (over: Partial<ConfigManifest> = {}): ConfigManifest => ConfigManifestSchema.parse({
  format: CONFIG_FORMAT, version: 1, exportedAt: 'now',
  objects: [{ universalId: uid(1), apiName: 'project', labelSingular: 'Project', labelPlural: 'Projects', fields: [{ universalId: uid(2), apiName: 'phase', label: 'Phase', type: 'TEXT' }] }],
  ...over,
});

describe('config manifest', () => {
  it('rejects other formats and bad api names', () => {
    expect(ConfigManifestSchema.safeParse({ format: 'x', version: 1, exportedAt: '' }).success).toBe(false);
    expect(ConfigManifestSchema.safeParse({ format: CONFIG_FORMAT, version: 1, exportedAt: '', objects: [{ universalId: uid(1), apiName: 'Bad Name', labelSingular: 'a', labelPlural: 'b' }] }).success).toBe(false);
  });
  it('derives stable ids for items that have none in the database', () => {
    expect(viewUniversalId('company', 'All')).toBe(viewUniversalId('company', 'All'));
    expect(viewUniversalId('company', 'All')).not.toBe(viewUniversalId('person', 'All'));
    expect(workflowUniversalId('a')).not.toBe(workflowUniversalId('b'));
  });
});

describe('diffConfig', () => {
  const empty = base({ objects: [] });
  it('reports creates against an empty tenant, objects and fields separately', () => {
    const d = diffConfig(base(), empty);
    expect(d.changes.map((c) => `${c.collection}:${c.key}:${c.op}`)).toEqual(['objects:project:create', 'objects.fields:project.phase:create']);
    expect(d.hasDestructive).toBe(false);
  });
  it('matches by api name, ignoring universal ids, so an identical config is empty', () => {
    const other = base({ objects: [{ universalId: uid(9), apiName: 'project', labelSingular: 'Project', labelPlural: 'Projects', fields: [{ universalId: uid(8), apiName: 'phase', label: 'Phase', type: 'TEXT', isNullable: true, isUnique: false }] }] });
    expect(diffConfig(base(), other).isEmpty).toBe(true);
  });
  it('flags updates, treats a type change as destructive and never applies it', () => {
    const changed = base({ objects: [{ universalId: uid(1), apiName: 'project', labelSingular: 'Programme', labelPlural: 'Projects', fields: [{ universalId: uid(2), apiName: 'phase', label: 'Phase', type: 'NUMBER', isNullable: true, isUnique: false }] }] });
    const d = diffConfig(changed, base());
    expect(d.changes.map((c) => `${c.collection}:${c.op}:${c.destructive}`)).toEqual(['objects:update:false', 'objects.fields:update:true']);
    expect(applicable(d).map((c) => c.collection)).toEqual(['objects']);
  });
  it('lists removals but never applies them', () => {
    const d = diffConfig(empty, base());
    expect(d.summary).toEqual({ create: 0, update: 0, delete: 2 });
    expect(d.hasDestructive).toBe(true);
    expect(applicable(d)).toEqual([]);
  });
  it('covers views, workflows and roles', () => {
    const src = base({
      views: [{ universalId: uid(3), name: 'All', object: 'project', type: 'TABLE', fields: [], filter: {}, sorts: [], groupBy: [], settings: {} }],
      workflows: [{ universalId: uid(4), name: 'Welcome', definition: { trigger: { type: 'manual' }, steps: [] }, active: true }],
      roles: [{ universalId: uid(5), label: 'Rep', canReadAll: true, canCreateAll: false, canUpdateAll: false, canSoftDeleteAll: false, canDestroyAll: false, canUpdateSettings: false, accessAllProgrammes: false, flags: [], objectPermissions: [] }],
    });
    const d = diffConfig(src, base());
    expect(d.changes.map((c) => c.collection).sort()).toEqual(['roles', 'views', 'workflows']);
  });
});

describe('maskRecord', () => {
  const fields = [
    { apiName: 'name', type: 'FULL_NAME' }, { apiName: 'emails', type: 'EMAILS' }, { apiName: 'phones', type: 'PHONES' }, { apiName: 'address', type: 'ADDRESS' },
    { apiName: 'companyName', type: 'TEXT' }, { apiName: 'stage', type: 'TEXT' }, { apiName: 'owner', type: 'RELATION' }, { apiName: 'amount', type: 'NUMBER' }, { apiName: 'bio', type: 'RICH_TEXT' },
  ];
  const rec = {
    name: { firstName: 'Amina', lastName: 'Bello' }, emails: { primaryEmail: 'amina@real.ng' }, phones: { primaryPhoneNumber: '08031234567' }, address: { street1: '12 Real Rd', city: 'Kano', country: 'Nigeria' },
    companyName: 'Real Co', stage: 'WON', owner: 'x', amount: 42, bio: { markdown: 'secret' },
  };
  it('masks personal data, keeps shape and non-personal values, drops relations and rich text', () => {
    const m = maskRecord(rec, fields, 3);
    expect(JSON.stringify(m)).not.toMatch(/Amina|Bello|real\.ng|0803|Real Rd|Real Co|secret/);
    expect(m.stage).toBe('WON');
    expect(m.amount).toBe(42);
    expect(m.address).toMatchObject({ city: 'Kano' });
    expect(m).not.toHaveProperty('owner');
    expect(m).not.toHaveProperty('bio');
    expect((m.emails as { primaryEmail: string }).primaryEmail).toMatch(/@example\.invalid$/);
  });
  it('is deterministic', () => {
    expect(maskRecord(rec, fields, 1)).toEqual(maskRecord(rec, fields, 1));
  });
});
