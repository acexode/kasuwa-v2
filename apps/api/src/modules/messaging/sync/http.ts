import { AuthError, ThrottleError } from './driver';

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/** Provider REST client: bearer auth, JSON in/out, and the error mapping the sync state machine relies on. */
export class RestClient {
  constructor(
    private readonly baseUrl: string,
    private readonly getToken: () => Promise<string>,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  async request<T = unknown>(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<T> {
    const url = path.startsWith('http') ? path : `${this.baseUrl}${path}`;
    const isRaw = typeof body === 'string';
    const res = await this.fetchFn(url, {
      method,
      headers: {
        authorization: `Bearer ${await this.getToken()}`,
        accept: 'application/json',
        ...(body !== undefined ? { 'content-type': isRaw ? 'text/plain' : 'application/json' } : {}),
        ...extraHeaders,
      },
      body: body === undefined ? undefined : isRaw ? body : JSON.stringify(body),
    });
    if (res.status === 401) throw new AuthError(`${method} ${path}: 401 unauthorized`);
    if (res.status === 429 || res.status === 503) {
      const retry = Number(res.headers.get('retry-after') ?? '30');
      throw new ThrottleError(`${method} ${path}: ${res.status}`, (Number.isFinite(retry) ? retry : 30) * 1000);
    }
    if (!res.ok) throw new HttpError(res.status, `${method} ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
    if (res.status === 204 || res.status === 202) return undefined as T;
    const ct = res.headers.get('content-type') ?? '';
    return (ct.includes('json') ? await res.json() : await res.text()) as T;
  }
}

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
