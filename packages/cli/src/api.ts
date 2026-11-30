import type { Profile } from './config';

export class ApiError extends Error {
  constructor(readonly status: number, readonly title: string, readonly detail: string, readonly body: unknown) {
    super(`${status} ${title}${detail ? `: ${detail}` : ''}`);
  }
}

export type Fetch = typeof fetch;

/** Minimal typed client for the Kasuwa REST API. Parses problem+json into ApiError. */
export class ApiClient {
  constructor(private readonly profile: Profile, private readonly fetchImpl: Fetch = fetch) {}

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.profile.url.replace(/\/$/, '')}/api/v1${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.profile.token}`,
        'x-kasuwa-tenant': this.profile.tenant,
        ...(this.profile.kind === 'api_key' ? { 'x-kasuwa-api-key': this.profile.token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
    if (!res.ok) {
      const p = (json ?? {}) as { title?: string; detail?: string };
      throw new ApiError(res.status, p.title ?? res.statusText, p.detail ?? text.slice(0, 300), json);
    }
    return json as T;
  }

  get = <T>(path: string) => this.request<T>('GET', path);
  post = <T>(path: string, body?: unknown) => this.request<T>('POST', path, body);
  del = <T>(path: string) => this.request<T>('DELETE', path);
}

/** Password login for development tenants: POST /auth/login, returns an access token profile. */
export async function loginWithPassword(url: string, tenant: string, email: string, password: string, fetchImpl: Fetch = fetch): Promise<Profile> {
  const res = await fetchImpl(`${url.replace(/\/$/, '')}/api/v1/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-kasuwa-tenant': tenant }, body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new ApiError(res.status, 'Login failed', await res.text(), null);
  const { accessToken } = (await res.json()) as { accessToken: string };
  return { url, tenant, token: accessToken, kind: 'access_token' };
}
