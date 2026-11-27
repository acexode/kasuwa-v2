import type { MailerMessage } from '../mailer/mailer';
import { parseMime, type ParsedMessage } from '../parse';
import type { ListResult, MailDriver, MessageRef, RemoteFolder, SentMessage } from './driver';
import { HttpError, RestClient, type FetchFn } from './http';

type GmailList = { messages?: { id: string; threadId: string }[]; nextPageToken?: string };
type GmailHistory = { history?: { messagesAdded?: { message: { id: string; labelIds?: string[] } }[] }[]; historyId?: string; nextPageToken?: string };
type GmailMessage = { id: string; threadId: string; labelIds?: string[]; raw?: string };

const SKIP_LABELS = ['SPAM', 'TRASH', 'DRAFT'];

export class GmailDriver implements MailDriver {
  private readonly api: RestClient;

  constructor(getToken: () => Promise<string>, fetchFn?: FetchFn, private readonly pubsubTopic = process.env.GOOGLE_PUBSUB_TOPIC ?? '') {
    this.api = new RestClient('https://gmail.googleapis.com/gmail/v1/users/me', getToken, fetchFn);
  }

  async listFolders(): Promise<RemoteFolder[]> {
    const res = await this.api.request<{ labels: { id: string; name: string; type: string }[] }>('GET', '/labels');
    return res.labels.map((l) => ({ externalId: l.id, name: l.name, role: l.type === 'system' ? l.id : null }));
  }

  async list(cursor: string | null, folders: string[] | null, limit: number): Promise<ListResult> {
    if (cursor) return this.listHistory(cursor, folders, limit);
    // Read the history id first so nothing that arrives during the listing is missed.
    const profile = await this.api.request<{ historyId: string }>('GET', '/profile');
    const refs: MessageRef[] = [];
    let pageToken: string | undefined;
    do {
      const qs = new URLSearchParams({ maxResults: String(Math.min(100, limit - refs.length)), q: '-in:spam -in:trash -in:drafts' });
      for (const f of folders ?? []) qs.append('labelIds', f);
      if (pageToken) qs.set('pageToken', pageToken);
      const page = await this.api.request<GmailList>('GET', `/messages?${qs}`);
      refs.push(...(page.messages ?? []).map((m) => ({ id: m.id })));
      pageToken = page.nextPageToken;
    } while (pageToken && refs.length < limit);
    return { refs, cursor: profile.historyId };
  }

  private async listHistory(cursor: string, folders: string[] | null, limit: number): Promise<ListResult> {
    const refs: MessageRef[] = [];
    let pageToken: string | undefined;
    let latest = cursor;
    try {
      do {
        const qs = new URLSearchParams({ startHistoryId: cursor, historyTypes: 'messageAdded', maxResults: '100' });
        if (pageToken) qs.set('pageToken', pageToken);
        const page = await this.api.request<GmailHistory>('GET', `/history?${qs}`);
        for (const h of page.history ?? []) {
          for (const a of h.messagesAdded ?? []) {
            const labels = a.message.labelIds ?? [];
            if (labels.some((l) => SKIP_LABELS.includes(l))) continue;
            if (folders && !labels.some((l) => folders.includes(l))) continue;
            if (!refs.some((r) => r.id === a.message.id)) refs.push({ id: a.message.id });
          }
        }
        if (page.historyId) latest = page.historyId;
        pageToken = page.nextPageToken;
      } while (pageToken && refs.length < limit);
    } catch (e) {
      // 404 = the history id expired; a full resync is required.
      if (e instanceof HttpError && e.status === 404) return { refs: [], cursor: null, resetRequired: true };
      throw e;
    }
    return { refs, cursor: latest };
  }

  async fetch(refs: MessageRef[]): Promise<ParsedMessage[]> {
    const out: ParsedMessage[] = [];
    for (const r of refs) {
      const m = await this.api.request<GmailMessage>('GET', `/messages/${r.id}?format=raw`);
      if (!m.raw) continue;
      out.push(await parseMime(Buffer.from(m.raw, 'base64url'), m.id, { providerThreadId: m.threadId, labels: m.labelIds ?? [], isRead: !(m.labelIds ?? []).includes('UNREAD') }));
    }
    return out;
  }

  async setRead(ref: MessageRef, read: boolean): Promise<void> {
    await this.api.request('POST', `/messages/${ref.id}/modify`, read ? { removeLabelIds: ['UNREAD'] } : { addLabelIds: ['UNREAD'] });
  }

  async archive(ref: MessageRef): Promise<void> {
    await this.api.request('POST', `/messages/${ref.id}/modify`, { removeLabelIds: ['INBOX'] });
  }

  async send(message: MailerMessage, raw: Buffer): Promise<SentMessage> {
    const threadId = (message.headers ?? {})['x-gmail-thread-id'];
    const res = await this.api.request<{ id: string; threadId: string }>('POST', '/messages/send', { raw: raw.toString('base64url'), ...(threadId ? { threadId } : {}) });
    return { providerMessageId: res.id, providerThreadId: res.threadId, headerMessageId: message.messageId?.replace(/^<|>$/g, '') ?? null };
  }

  async subscribe(): Promise<{ id: string; expiresAt: Date } | null> {
    if (!this.pubsubTopic) return null;
    const res = await this.api.request<{ historyId: string; expiration: string }>('POST', '/watch', { topicName: this.pubsubTopic, labelIds: ['INBOX'] });
    return { id: res.historyId, expiresAt: new Date(Number(res.expiration)) };
  }

  /** Gmail watches have no id to renew: calling watch again extends them. */
  async renewSubscription(): Promise<{ id: string; expiresAt: Date }> {
    const s = await this.subscribe();
    if (!s) throw new Error('GOOGLE_PUBSUB_TOPIC is not configured');
    return s;
  }
}
