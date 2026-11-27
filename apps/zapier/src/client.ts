import type { ObjectMeta } from './fields';

/** The slice of the Zapier platform runtime this app uses. */
export type Z = {
  request(opts: { url: string; method?: string; headers?: Record<string, string>; params?: Record<string, string | number | undefined>; body?: unknown; skipThrowForStatus?: boolean }): Promise<{ status: number; data: unknown }>;
  errors: { Error: new (message: string, code?: string, status?: number) => Error; HaltedError: new (message: string) => Error };
};
export type AuthData = { apiKey: string; tenant: string; baseUrl?: string };
export type Bundle<I = Record<string, unknown>> = { authData: AuthData; inputData: I; targetUrl?: string; subscribeData?: { id?: string }; cleanedRequest?: unknown };

export const DEFAULT_BASE_URL = 'https://app.kasuwa.dev';
const base = (a: AuthData) => (a.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');

/** Calls the Kasuwa REST API as the key's owner in the connected tenant. */
export async function call<T = unknown>(z: Z, bundle: Bundle<unknown>, method: string, path: string, opts: { params?: Record<string, string | number | undefined>; body?: unknown } = {}): Promise<T> {
  const res = await z.request({
    url: `${base(bundle.authData)}/api/v1${path}`, method, params: opts.params, body: opts.body,
    headers: { Authorization: `Bearer ${bundle.authData.apiKey}`, 'X-Kasuwa-Tenant': bundle.authData.tenant, Accept: 'application/json' },
  });
  return res.data as T;
}

export async function loadObjects(z: Z, bundle: Bundle<unknown>): Promise<ObjectMeta[]> {
  const res = await call<{ data: ObjectMeta[] }>(z, bundle, 'GET', '/metadata/objects');
  return res.data.filter((o) => o.isActive && o.apiName !== 'timelineActivity');
}

export async function loadObject(z: Z, bundle: Bundle<unknown>, apiName: string): Promise<ObjectMeta> {
  const o = (await loadObjects(z, bundle)).find((x) => x.apiName === apiName);
  if (!o) throw new z.errors.Error(`Unknown object "${apiName}"`, 'unknown_object', 400);
  return o;
}
