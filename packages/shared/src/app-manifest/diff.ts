import { MANIFEST_COLLECTIONS, type AppManifest } from './manifest';

export type ManifestChange = {
  collection: string;
  universalId: string;
  label: string;
  op: 'create' | 'update' | 'delete';
  /** Deleting or changing data-shape items can lose tenant data. */
  destructive: boolean;
};

export type ManifestDiff = { changes: ManifestChange[]; hasDestructive: boolean; isEmpty: boolean };

/** Stable JSON: object keys sorted so equal content compares equal. */
export function stableManifestStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stableManifestStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableManifestStringify(o[k])}`).join(',')}}`;
}

type Item = { universalId: string; name?: string; apiName?: string; label?: string; key?: string };
const labelOf = (i: Item) => i.apiName ?? i.name ?? i.key ?? i.label ?? i.universalId;

/** Fields inside an object are diffed as their own collection so removing one is flagged on its own. */
function flatten(m: AppManifest | null): Map<string, Map<string, Item>> {
  const out = new Map<string, Map<string, Item>>();
  const put = (col: string, items: Item[]) => out.set(col, new Map(items.map((i) => [i.universalId, i])));
  for (const c of MANIFEST_COLLECTIONS) {
    const items = (m?.[c] ?? []) as (Item & { fields?: Item[] })[];
    if (c === 'objects') {
      put('objects', items.map(({ fields: _f, ...rest }) => rest as Item));
      put('objects.fields', items.flatMap((o) => (o.fields ?? []).map((f) => ({ ...f, apiName: `${o.apiName}.${f.apiName}` }))));
    } else put(c, items);
  }
  put('role', m?.role ? [m.role as Item] : []);
  return out;
}

const DESTRUCTIVE_COLLECTIONS = new Set(['objects', 'objects.fields', 'fieldExtensions']);

/** Diff two manifests by universalId. `prev` is null on first install, `next` null on uninstall. */
export function diffManifests(prev: AppManifest | null, next: AppManifest | null): ManifestDiff {
  const a = flatten(prev);
  const b = flatten(next);
  const changes: ManifestChange[] = [];
  for (const col of new Set([...a.keys(), ...b.keys()])) {
    const before = a.get(col) ?? new Map<string, Item>();
    const after = b.get(col) ?? new Map<string, Item>();
    for (const [id, item] of after) {
      const old = before.get(id);
      if (!old) changes.push({ collection: col, universalId: id, label: labelOf(item), op: 'create', destructive: false });
      else if (stableManifestStringify(old) !== stableManifestStringify(item)) {
        const typeChanged = col === 'objects.fields' && (old as { type?: string }).type !== (item as { type?: string }).type;
        changes.push({ collection: col, universalId: id, label: labelOf(item), op: 'update', destructive: typeChanged });
      }
    }
    for (const [id, item] of before) {
      if (!after.has(id)) changes.push({ collection: col, universalId: id, label: labelOf(item), op: 'delete', destructive: DESTRUCTIVE_COLLECTIONS.has(col) });
    }
  }
  return { changes, hasDestructive: changes.some((c) => c.destructive), isEmpty: changes.length === 0 };
}
