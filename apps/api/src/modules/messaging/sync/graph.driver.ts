import { randomBytes } from 'node:crypto';
import type { MailerMessage } from '../mailer/mailer';
import { parseMime, type ParsedMessage } from '../parse';
import type { ListResult, MailDriver, MessageRef, RemoteFolder, SentMessage } from './driver';
import { HttpError, RestClient, type FetchFn } from './http';

type Paged<T> = { value: T[]; '@odata.nextLink'?: string; '@odata.deltaLink'?: string };
type GraphFolder = { id: string; displayName: string; wellKnownName?: string };
type GraphMeta = { id: string; conversationId?: string; isRead?: boolean; parentFolderId?: string; '@removed'?: unknown; isDraft?: boolean };

const SKIP_FOLDERS = ['junkemail', 'deleteditems', 'drafts'];

/** Cursor: `{ [folderId]: deltaLink }`. */
type DeltaCursor = Record<string, string>;

export class GraphDriver implements MailDriver {
  private readonly api: RestClient;

  constructor(getToken: () => Promise<string>, fetchFn?: FetchFn) {
    this.api = new RestClient('https://graph.microsoft.com/v1.0', getToken, fetchFn);
  }

  async listFolders(): Promise<RemoteFolder[]> {
    const res = await this.api.request<Paged<GraphFolder>>('GET', '/me/mailFolders?$top=100');
    return res.value.map((f) => ({ externalId: f.id, name: f.displayName, role: f.wellKnownName ?? null }));
  }

  async list(cursor: string | null, folders: string[] | null, limit: number): Promise<ListResult> {
    const prev: DeltaCursor = cursor ? (JSON.parse(cursor) as DeltaCursor) : {};
    const all = await this.listFolders();
    const targets = all.filter((f) => !SKIP_FOLDERS.includes(f.role ?? '') && (!folders || folders.includes(f.externalId)));
    const next: DeltaCursor = { ...prev };
    const refs: MessageRef[] = [];
    for (const f of targets) {
      let url: string | undefined = prev[f.externalId] ?? `/me/mailFolders/${f.externalId}/messages/delta?$select=id,isDraft`;
      try {
        while (url) {
          const page: Paged<GraphMeta> = await this.api.request<Paged<GraphMeta>>('GET', url);
          for (const m of page.value) if (!m['@removed'] && !m.isDraft) refs.push({ id: m.id, folder: f.externalId });
          if (page['@odata.deltaLink']) next[f.externalId] = page['@odata.deltaLink'];
          url = page['@odata.nextLink'];
          if (refs.length >= limit && url) {
            next[f.externalId] = url; // resume mid-delta next run
            url = undefined;
          }
        }
      } catch (e) {
        // 410 Gone = delta token expired for this folder; restart it from scratch next time.
        if (e instanceof HttpError && e.status === 410) delete next[f.externalId];
        else throw e;
      }
    }
    return { refs, cursor: JSON.stringify(next) };
  }

  async fetch(refs: MessageRef[]): Promise<ParsedMessage[]> {
    const out: ParsedMessage[] = [];
    for (const r of refs) {
      const meta = await this.api.request<GraphMeta>('GET', `/me/messages/${r.id}?$select=id,conversationId,isRead,parentFolderId`);
      const mime = await this.api.request<string>('GET', `/me/messages/${r.id}/$value`, undefined, { accept: 'message/rfc822' });
      out.push(await parseMime(mime, r.id, { providerThreadId: meta.conversationId ?? null, isRead: meta.isRead ?? false, folderExternalId: meta.parentFolderId }));
    }
    return out;
  }

  async setRead(ref: MessageRef, read: boolean): Promise<void> {
    await this.api.request('PATCH', `/me/messages/${ref.id}`, { isRead: read });
  }

  async archive(ref: MessageRef): Promise<void> {
    await this.api.request('POST', `/me/messages/${ref.id}/move`, { destinationId: 'archive' });
  }

  /** Graph accepts a base64 MIME body on /sendMail, which preserves threading headers exactly. */
  async send(message: MailerMessage, raw: Buffer): Promise<SentMessage> {
    await this.api.request('POST', '/me/sendMail', raw.toString('base64'));
    // sendMail returns 202 with no id; the sent copy is reconciled during sync by Message-ID.
    const headerId = message.messageId?.replace(/^<|>$/g, '') ?? null;
    return { providerMessageId: headerId ?? randomBytes(8).toString('hex'), headerMessageId: headerId };
  }

  async subscribe(webhookUrl: string): Promise<{ id: string; expiresAt: Date } | null> {
    const expiresAt = new Date(Date.now() + 2.9 * 24 * 3600 * 1000);
    const res = await this.api.request<{ id: string; expirationDateTime: string }>('POST', '/subscriptions', {
      changeType: 'created',
      notificationUrl: webhookUrl,
      resource: "me/mailFolders('inbox')/messages",
      expirationDateTime: expiresAt.toISOString(),
      clientState: randomBytes(16).toString('hex'),
    });
    return { id: res.id, expiresAt: new Date(res.expirationDateTime) };
  }

  async renewSubscription(id: string): Promise<{ id: string; expiresAt: Date }> {
    const expiresAt = new Date(Date.now() + 2.9 * 24 * 3600 * 1000);
    const res = await this.api.request<{ id: string; expirationDateTime: string }>('PATCH', `/subscriptions/${id}`, { expirationDateTime: expiresAt.toISOString() });
    return { id: res.id, expiresAt: new Date(res.expirationDateTime) };
  }
}
