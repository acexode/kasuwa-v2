import { API_BASE, getAccessToken, getTenant, refreshAccessToken } from '@/lib/api';

/** Parses a growing Server-Sent Events buffer. Returns the complete data payloads and the unconsumed rest. */
export function parseSseChunk(buffer: string): { events: unknown[]; rest: string } {
  const parts = buffer.split('\n\n');
  const rest = parts.pop() ?? '';
  const events: unknown[] = [];
  for (const p of parts) {
    const data = p
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n');
    if (!data) continue;
    try {
      events.push(JSON.parse(data));
    } catch {
      // Ignore malformed frames; the stream continues.
    }
  }
  return { events, rest };
}

/**
 * Opens an SSE response with fetch (EventSource cannot send headers or POST bodies) and calls `onEvent` per frame.
 * Retries once with a refreshed token on 401.
 */
export async function streamSse(path: string, opts: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal; onEvent: (e: unknown) => void }): Promise<void> {
  const send = () => {
    const headers: Record<string, string> = { Accept: 'text/event-stream' };
    const token = getAccessToken();
    const tenant = getTenant();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (tenant) headers['X-Kasuwa-Tenant'] = tenant;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(`${API_BASE}${path}`, { method: opts.method ?? 'POST', headers, credentials: 'same-origin', signal: opts.signal, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  };
  let res = await send();
  if (res.status === 401 && (await refreshAccessToken())) res = await send();
  if (!res.ok || !res.body) {
    let detail = res.statusText;
    try {
      detail = ((await res.json()) as { detail?: string; title?: string }).detail ?? detail;
    } catch {
      // keep status text
    }
    throw new Error(detail || `Request failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { events, rest } = parseSseChunk(buffer);
    buffer = rest;
    for (const e of events) opts.onEvent(e);
  }
}
