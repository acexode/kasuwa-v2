import { takeEarlyRefresh } from './early-refresh';
import type { ProblemDetails } from './contracts';

/**
 * Typed fetch client for the Kasuwa API (ARCHITECTURE §6).
 *
 * - Same-origin: Next rewrites /api/* to the API, so the refresh cookie is first-party.
 * - Attaches `Authorization: Bearer` (in-memory access token) and `X-Kasuwa-Tenant` (slug set by the [tenant] layout).
 * - On 401 it refreshes ONCE (single-flight across concurrent calls) and retries; if that fails it calls `onAuthFailure`.
 * - Non-2xx responses throw `ApiError`, parsed from application/problem+json.
 *
 * Usage: `const { data } = await api.get<ListResponse<RecordRow>>('/records/person', { query: { limit: 50 } })`
 */
export const API_BASE = '/api/v1';

export class ApiError extends Error {
  readonly status: number;
  readonly title: string;
  readonly detail?: string;
  readonly type?: string;
  readonly errors: { field: string; message: string }[];

  constructor(p: ProblemDetails) {
    super(p.detail ?? p.title);
    this.name = 'ApiError';
    this.status = p.status;
    this.title = p.title;
    this.detail = p.detail;
    this.type = p.type;
    this.errors = p.errors ?? [];
  }

  /** Map of field -> message for form display. */
  get fieldErrors(): Record<string, string> {
    return Object.fromEntries(this.errors.map((e) => [e.field, e.message]));
  }
  get isUnauthorized() { return this.status === 401; }
  get isForbidden() { return this.status === 403; }
  get isNotFound() { return this.status === 404; }
  get isConflict() { return this.status === 412 || this.status === 409; }
  get isValidation() { return this.status === 400 || this.status === 422; }
}

export type RequestOptions = {
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** POSTs: makes the call safely retryable (stored 24h server-side). */
  idempotencyKey?: string;
  /** PATCH: the record's updatedAt, sent as If-Match (412 on conflict). */
  ifMatch?: string;
  /** Override the tenant slug for this call. */
  tenant?: string;
};

let accessToken: string | null = null;
let tenantSlug: string | null = null;
let onAuthFailure: (() => void) | null = null;
let refreshing: Promise<string | null> | null = null;
let impersonating = false;
let onImpersonationEnd: (() => void) | null = null;

export const setAccessToken = (t: string | null) => { accessToken = t; };
export const getAccessToken = () => accessToken;
export const setTenant = (slug: string | null) => { tenantSlug = slug; };
export const getTenant = () => tenantSlug;
/**
 * While impersonating, the refresh cookie still belongs to the real user, so a 401 must NOT refresh (that would silently
 * swap the session back). It ends the impersonation instead.
 */
export const setImpersonating = (on: boolean, onEnd: (() => void) | null = null) => { impersonating = on; onImpersonationEnd = on ? onEnd : null; };
export const setOnAuthFailure = (fn: (() => void) | null) => { onAuthFailure = fn; };

const AUTH_NO_RETRY = ['/auth/login', '/auth/signup', '/auth/refresh', '/auth/logout'];

async function parseProblem(res: Response): Promise<ApiError> {
  try {
    const j = (await res.json()) as Partial<ProblemDetails>;
    return new ApiError({ title: j.title ?? res.statusText ?? 'Request failed', status: j.status ?? res.status, detail: j.detail, type: j.type, errors: j.errors });
  } catch {
    return new ApiError({ title: res.statusText || 'Request failed', status: res.status });
  }
}

/** Single-flight refresh. Resolves to the new token or null. */
export function refreshAccessToken(): Promise<string | null> {
  refreshing ??= (async () => {
    try {
      // The first call after a page load reuses the refresh the <head> script already started.
      const early = takeEarlyRefresh();
      if (early) {
        const j = await early;
        if (!j?.accessToken) return null;
        accessToken = j.accessToken;
        return j.accessToken;
      }
      const res = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'same-origin' });
      if (!res.ok) return null;
      const { accessToken: t } = (await res.json()) as { accessToken: string };
      accessToken = t;
      return t;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

function buildUrl(path: string, query?: RequestOptions['query']) {
  const u = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
  if (!query) return u;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) qs.set(k, String(v));
  const s = qs.toString();
  return s ? `${u}?${s}` : u;
}

async function send(method: string, path: string, o: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json, application/problem+json', ...o.headers };
  if (o.body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const tenant = o.tenant ?? tenantSlug;
  if (tenant) headers['X-Kasuwa-Tenant'] = tenant;
  if (o.idempotencyKey) headers['Idempotency-Key'] = o.idempotencyKey;
  if (o.ifMatch) headers['If-Match'] = o.ifMatch;
  return fetch(buildUrl(path, o.query), {
    method,
    headers,
    credentials: 'same-origin',
    signal: o.signal,
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
}

/** Workspace policy gates (expired password, required two-factor) leave one place to fix it: the user's own security page. */
let goTo = (url: string) => window.location.assign(url);
/** Tests swap the navigation out. */
export const setPolicyGateNavigation = (fn: (url: string) => void) => { goTo = fn; };
/** True for the two workspace policy gates; the security page explains them, so they never also raise an error toast. */
export const isPolicyGate = (p: { status?: number; type?: string }): boolean => p.status === 403 && /(password-expired|two-factor-required)$/.test(p.type ?? '');
function sendToSecuritySetup(p: ApiError) {
  if (typeof window === 'undefined' || !tenantSlug || !isPolicyGate(p)) return;
  const target = `/${tenantSlug}/settings/profile/security`;
  if (!window.location.pathname.startsWith(target)) goTo(`${target}?required=${p.type?.endsWith('password-expired') ? 'password' : '2fa'}`);
}

export async function request<T>(method: string, path: string, o: RequestOptions = {}): Promise<T> {
  let res = await send(method, path, o);
  if (res.status === 401 && impersonating) onImpersonationEnd?.();
  else if (res.status === 401 && !AUTH_NO_RETRY.includes(path)) {
    const t = await refreshAccessToken();
    if (t) res = await send(method, path, o);
    if (res.status === 401) onAuthFailure?.();
  }
  if (!res.ok) {
    const problem = await parseProblem(res);
    sendToSecuritySetup(problem);
    throw problem;
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, o?: RequestOptions) => request<T>('GET', path, o),
  post: <T>(path: string, body?: unknown, o?: RequestOptions) => request<T>('POST', path, { ...o, body }),
  patch: <T>(path: string, body?: unknown, o?: RequestOptions) => request<T>('PATCH', path, { ...o, body }),
  put: <T>(path: string, body?: unknown, o?: RequestOptions) => request<T>('PUT', path, { ...o, body }),
  delete: <T = void>(path: string, o?: RequestOptions) => request<T>('DELETE', path, o),
};
