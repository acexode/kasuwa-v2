import { describe, expect, it } from 'vitest';
import { validateUiTree, UiTreeError, diffManifests, ManifestError, parseAppManifest, summarizeRequestedPermissions, type AppManifest } from './index';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const base = () => ({
  universalId: id(1),
  slug: 'demo',
  name: 'Demo',
  version: '1.0.0',
  objects: [{
    universalId: id(2), apiName: 'ticket', labelSingular: 'Ticket', labelPlural: 'Tickets',
    fields: [{ universalId: id(3), apiName: 'title', label: 'Title', type: 'TEXT' }],
  }],
  logicFunctions: [{ universalId: id(4), name: 'hello', networkAllowlist: ['api.example.com'], triggers: [{ type: 'http', universalId: id(5), path: '/hello' }] }],
  commandItems: [{ universalId: id(6), label: 'Say hi', action: { kind: 'function', logicFunctionUniversalId: id(4) } }],
  variables: [{ universalId: id(7), key: 'API_TOKEN', isSecret: true, isRequired: true }],
  role: { universalId: id(8), label: 'Demo app', canReadAll: true, permissionFlags: ['WORKFLOWS'], objectPermissions: [{ object: 'ticket', canRead: true, canCreate: true }] },
});

describe('app manifest', () => {
  it('parses and applies defaults', () => {
    const m = parseAppManifest(base());
    expect(m.billing).toEqual({ model: 'free' });
    expect(m.logicFunctions[0]?.timeoutMs).toBe(10_000);
    expect(m.objects[0]?.fields[0]?.isNullable).toBe(true);
  });

  it('rejects duplicate universal ids and dangling references', () => {
    const bad = base();
    bad.commandItems[0]!.action = { kind: 'function', logicFunctionUniversalId: id(99) };
    bad.variables[0]!.universalId = id(2);
    try {
      parseAppManifest(bad);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ManifestError);
      const msg = (e as ManifestError).problems.join('\n');
      expect(msg).toContain('unknown logic function');
      expect(msg).toContain('duplicate universalId');
    }
  });

  it('rejects secret defaults and bad semver', () => {
    expect(() => parseAppManifest({ ...base(), version: 'one' })).toThrow(ManifestError);
    const b = base();
    (b.variables[0] as Record<string, unknown>).defaultValue = 'x';
    expect(() => parseAppManifest(b)).toThrow(/secret variable/);
  });

  it('summarises requested permissions', () => {
    const s = summarizeRequestedPermissions(parseAppManifest(base()));
    expect(s.broad).toContain('read all records');
    expect(s.objectAccess).toEqual([{ object: 'ticket', actions: ['read', 'create'] }]);
    expect(s.network).toEqual(['api.example.com']);
    expect(s.secrets).toEqual(['API_TOKEN']);
  });
});

describe('manifest diff', () => {
  const m1 = parseAppManifest(base());

  it('first install creates everything, identical re-apply is empty', () => {
    const d = diffManifests(null, m1);
    expect(d.changes.every((c) => c.op === 'create')).toBe(true);
    expect(d.changes.map((c) => c.collection)).toContain('objects.fields');
    expect(diffManifests(m1, parseAppManifest(base())).isEmpty).toBe(true);
  });

  it('detects updates, and flags removed fields as destructive', () => {
    const next = base();
    next.logicFunctions[0]!.name = 'hello2';
    next.objects[0]!.fields = [];
    const d = diffManifests(m1, parseAppManifest(next));
    expect(d.changes.find((c) => c.collection === 'logicFunctions')?.op).toBe('update');
    const del = d.changes.find((c) => c.op === 'delete');
    expect(del).toMatchObject({ collection: 'objects.fields', destructive: true });
    expect(d.hasDestructive).toBe(true);
  });

  it('removing an app deletes all items', () => {
    const d = diffManifests(m1 as AppManifest, null);
    expect(d.changes.every((c) => c.op === 'delete')).toBe(true);
  });
});

describe('ui tree allow-list', () => {
  it('accepts allow-listed components and handler references', () => {
    const tree = validateUiTree({ tag: 'stack', props: { gap: 2 }, children: [
      { tag: 'heading', props: { level: 2 }, children: ['Hi'] },
      { tag: 'button', props: { variant: 'primary', onClick: { $fn: 'h1' } }, children: ['Go'] },
      { tag: 'input', props: { value: 'x', onChange: { $fn: 'h2' } } },
    ] });
    expect(tree.children).toHaveLength(3);
  });

  it('rejects unknown components, unknown props, raw functions-as-strings and html escapes', () => {
    expect(() => validateUiTree({ tag: 'script', props: {}, children: ['alert(1)'] })).toThrow(UiTreeError);
    expect(() => validateUiTree({ tag: 'iframe', props: { src: 'https://evil.example' } })).toThrow(/not allowed/);
    expect(() => validateUiTree({ tag: 'button', props: { onClick: 'alert(1)' }, children: [] })).toThrow(/invalid props/);
    expect(() => validateUiTree({ tag: 'text', props: { dangerouslySetInnerHTML: { __html: '<b>x</b>' } }, children: [] })).toThrow(/invalid props/);
    expect(() => validateUiTree({ tag: 'text', props: {}, children: [{ tag: 'text', props: {}, children: [] }] })).toThrow(/only accepts text/);
    expect(() => validateUiTree({ tag: 'constructor', props: {} })).toThrow(/not allowed/);
    expect(() => validateUiTree(null)).toThrow(UiTreeError);
  });

  it('bounds depth and size', () => {
    let deep: unknown = { tag: 'stack', props: {}, children: [] };
    for (let i = 0; i < 30; i++) deep = { tag: 'stack', props: {}, children: [deep] };
    expect(() => validateUiTree(deep)).toThrow(/deeply/);
    const wide = { tag: 'stack', props: {}, children: Array.from({ length: 2100 }, () => ({ tag: 'separator', props: {} })) };
    expect(() => validateUiTree(wide)).toThrow(/too many/);
  });
});
