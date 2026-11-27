import { API_BASE, getAccessToken, getTenant } from '@/lib/api';
import type { Target } from './api';

export const DEFAULT_CHUNK = 1024 * 1024;

export type UploadResult = { fileId: string };
export type UploadOptions = {
  target?: Target;
  chunkSize?: number;
  /** Called with bytes confirmed by the server (so progress never runs ahead of what is stored). */
  onProgress?: (received: number, total: number) => void;
  signal?: AbortSignal;
  /** Resume a previous session instead of starting a new one. */
  resumeSessionId?: string;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
};

type Session = { id: string; received: number; status: 'open' | 'complete' | 'aborted'; fileId: string | null; totalSize: number };

export class UploadError extends Error {
  constructor(message: string, readonly status: number, readonly sessionId?: string) {
    super(message);
    this.name = 'UploadError';
  }
}

const headers = (extra: Record<string, string> = {}): Record<string, string> => {
  const h: Record<string, string> = { ...extra };
  const tok = getAccessToken();
  const tenant = getTenant();
  if (tok) h.Authorization = `Bearer ${tok}`;
  if (tenant) h['X-Kasuwa-Tenant'] = tenant;
  return h;
};

/**
 * Resumable chunked upload against `/uploads`. A failed or conflicting chunk re-reads the server's offset and
 * continues from there, so a dropped connection costs at most one chunk. Pass `resumeSessionId` (from a thrown
 * `UploadError.sessionId`) to continue after a page reload or a longer outage.
 */
export async function uploadFile(file: Blob & { name: string }, opts: UploadOptions = {}): Promise<UploadResult> {
  const f = opts.fetchImpl ?? fetch;
  const chunk = opts.chunkSize ?? DEFAULT_CHUNK;
  const maxRetries = opts.maxRetries ?? 3;

  const json = async <T,>(res: Response): Promise<T> => {
    const body = (await res.json().catch(() => ({}))) as { data?: T; detail?: string; title?: string };
    if (!res.ok) throw new UploadError(body.detail ?? body.title ?? `Upload failed (${res.status})`, res.status);
    return body.data as T;
  };

  let session: Session;
  if (opts.resumeSessionId) {
    session = await json<Session>(await f(`${API_BASE}/uploads/${opts.resumeSessionId}`, { headers: headers(), signal: opts.signal }));
  } else {
    session = await json<Session>(await f(`${API_BASE}/uploads`, {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name: file.name, mimeType: file.type || 'application/octet-stream', size: file.size, target: opts.target }),
      signal: opts.signal,
    }));
  }

  let offset = session.received;
  let failures = 0;
  opts.onProgress?.(offset, file.size);
  while (session.status === 'open' && offset < file.size) {
    const body = file.slice(offset, Math.min(offset + chunk, file.size));
    try {
      const res = await f(`${API_BASE}/uploads/${session.id}`, {
        method: 'PUT',
        headers: headers({ 'Upload-Offset': String(offset), 'Content-Type': 'application/octet-stream' }),
        body,
        signal: opts.signal,
      });
      if (res.status === 409) {
        // Someone (a retry) already stored this range: ask where the server is and carry on from there.
        session = await json<Session>(await f(`${API_BASE}/uploads/${session.id}`, { headers: headers(), signal: opts.signal }));
        offset = session.received;
        continue;
      }
      session = await json<Session>(res);
      offset = session.received;
      failures = 0;
      opts.onProgress?.(offset, file.size);
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      if (e instanceof UploadError && e.status >= 400 && e.status < 500) throw new UploadError(e.message, e.status, session.id);
      if (++failures > maxRetries) throw new UploadError((e as Error).message, 0, session.id);
      // Network blip: the chunk may or may not have landed, so re-sync before retrying.
      try {
        session = await json<Session>(await f(`${API_BASE}/uploads/${session.id}`, { headers: headers(), signal: opts.signal }));
        offset = session.received;
      } catch {
        /* still offline: loop and retry */
      }
    }
  }
  if (session.status !== 'complete' || !session.fileId) throw new UploadError('Upload did not complete', 0, session.id);
  return { fileId: session.fileId };
}
