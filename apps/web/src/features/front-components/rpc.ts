/**
 * The complete list of things a sandboxed component may ask the host to do. Everything runs as the viewing user,
 * so record access is limited by that user's permissions, never the app's.
 */
export type RpcDeps = {
  tenant: string;
  api: {
    get<T>(path: string, o?: { query?: Record<string, string | number | boolean | null | undefined> }): Promise<T>;
    post<T>(path: string, body?: unknown): Promise<T>;
    patch<T>(path: string, body?: unknown): Promise<T>;
    delete<T>(path: string): Promise<T>;
  };
  navigate(href: string): void;
  toast(message: string): void;
};

const OBJECT_RE = /^[a-z][a-zA-Z0-9]{0,62}$/;
const ID_RE = /^[0-9a-fA-F-]{8,40}$/;

const obj = (v: unknown): string => {
  if (typeof v !== 'string' || !OBJECT_RE.test(v)) throw new Error('invalid object name');
  return v;
};
const id = (v: unknown): string => {
  if (typeof v !== 'string' || !ID_RE.test(v)) throw new Error('invalid record id');
  return v;
};
const plain = (v: unknown): Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('data must be an object');
  return v as Record<string, unknown>;
};

/** Only paths inside this workspace; no protocols, no protocol-relative URLs. */
export function safeInternalPath(tenant: string, p: unknown): string {
  if (typeof p !== 'string' || p.length > 500) throw new Error('invalid path');
  if (!p.startsWith(`/${tenant}/`) || p.includes('//') || p.includes(String.fromCharCode(92)) || p.split('/').some((seg) => seg === '..' || seg === '.') || [...p].some((ch) => ch.charCodeAt(0) < 32)) throw new Error('navigation is limited to this workspace');
  return p;
}

export const RPC_METHODS = ['records.find', 'records.get', 'records.create', 'records.update', 'records.delete', 'navigate', 'toast'] as const;

export async function handleRpc(method: string, args: unknown[], d: RpcDeps): Promise<unknown> {
  switch (method) {
    case 'records.find': {
      const o = (args[1] ?? {}) as { filter?: unknown; sort?: unknown; limit?: unknown; cursor?: unknown };
      const limit = typeof o.limit === 'number' ? Math.min(Math.max(Math.trunc(o.limit), 1), 200) : 50;
      return d.api.post(`/records/${obj(args[0])}/query`, { filter: o.filter, sort: typeof o.sort === 'string' ? o.sort : undefined, limit, cursor: typeof o.cursor === 'string' ? o.cursor : undefined });
    }
    case 'records.get': {
      try {
        return ((await d.api.get<{ data: unknown }>(`/records/${obj(args[0])}/${id(args[1])}`)) as { data: unknown }).data;
      } catch (e) {
        if ((e as { status?: number }).status === 404) return null;
        throw e;
      }
    }
    case 'records.create': return ((await d.api.post<{ data: unknown }>(`/records/${obj(args[0])}`, plain(args[1]))) as { data: unknown }).data;
    case 'records.update': return ((await d.api.patch<{ data: unknown }>(`/records/${obj(args[0])}/${id(args[1])}`, plain(args[2]))) as { data: unknown }).data;
    case 'records.delete': await d.api.delete(`/records/${obj(args[0])}/${id(args[1])}`); return null;
    case 'navigate': d.navigate(safeInternalPath(d.tenant, args[0])); return null;
    case 'toast': {
      if (typeof args[0] !== 'string') throw new Error('message must be text');
      d.toast(args[0].slice(0, 300));
      return null;
    }
    default:
      throw new Error(`"${method}" is not available to front components`);
  }
}
