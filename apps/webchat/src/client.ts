/** API client for the public web chat endpoints. `fetch` is injectable so it can be tested without a network. */
export type ChatConfig = { name: string; title: string; greeting: string; brandColor: string; preChatFields: string[]; offlineMessage: string; online: boolean };
export type ChatMessage = { id: string; from: 'visitor' | 'agent' | 'bot'; text: string | null; media?: { name?: string; mimeType?: string; fileId?: string }[]; at: string };
export type Poll = { messages: ChatMessage[]; agentTyping: boolean };
type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string | Blob }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class ChatApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function createClient(apiBase: string, token: string, fetchFn: FetchLike = (u, i) => fetch(u, i as RequestInit)) {
  const root = apiBase.replace(/\/$/, '') + '/api/v1/public/webchat';
  let session: string | null = null;
  const call = async <T>(path: string, init: { method?: string; headers?: Record<string, string>; body?: string | Blob } = {}): Promise<T> => {
    const headers: Record<string, string> = { ...init.headers };
    if (session) headers['x-webchat-session'] = session;
    if (typeof init.body === 'string') headers['content-type'] = 'application/json';
    const res = await fetchFn(root + path, { ...init, headers });
    const body = (await res.json().catch(() => ({}))) as { data?: T; detail?: string; title?: string };
    if (!res.ok) throw new ChatApiError(res.status, body.detail ?? body.title ?? `Request failed (${res.status})`);
    return body.data as T;
  };
  return {
    setSession(s: string | null) { session = s; },
    config: () => call<ChatConfig>(`/${token}/config`),
    start: async (v: { name?: string; email?: string; phone?: string }) => {
      const r = await call<{ sessionToken: string }>(`/${token}/sessions`, { method: 'POST', body: JSON.stringify(v) });
      session = r.sessionToken;
      return r.sessionToken;
    },
    send: (text: string, fileId?: string) => call<{ messageId: string }>('/messages', { method: 'POST', body: JSON.stringify({ text: text || undefined, fileId }) }),
    poll: (after?: string) => call<Poll>(`/messages${after ? `?after=${encodeURIComponent(after)}` : ''}`),
    upload: (file: { name: string; type: string; blob: Blob }) => call<{ fileId: string; name: string }>('/files', { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) }, body: file.blob }),
    offline: (v: { name?: string; email: string; message: string }) => call<{ ok: boolean; sessionToken: string }>(`/${token}/offline`, { method: 'POST', body: JSON.stringify(v) }),
  };
}

/** Appends new messages, ignoring ones already shown (polling can overlap), keeping chronological order. */
export function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const seen = new Set(current.map((m) => m.id));
  const added = incoming.filter((m) => !seen.has(m.id));
  return added.length ? [...current, ...added].sort((a, b) => a.at.localeCompare(b.at)) : current;
}

export const isEmail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const ALLOWED_UPLOAD = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)$/;
