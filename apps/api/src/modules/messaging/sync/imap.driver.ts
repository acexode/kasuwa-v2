import { ImapFlow } from 'imapflow';
import { createTransport } from 'nodemailer';
import { toNodemailer, type MailerMessage } from '../mailer/mailer';
import { parseMime, type ParsedMessage } from '../parse';
import { AuthError, type ListResult, type MailDriver, type MessageRef, type RemoteFolder, type SentMessage } from './driver';

export type ImapSmtpParams = {
  imap: { host: string; port: number; secure: boolean; user: string; pass: string; allowSelfSigned?: boolean };
  smtp: { host: string; port: number; secure: boolean; user: string; pass: string; allowSelfSigned?: boolean };
  caldav?: { url: string; user: string; pass: string };
};

/** Per-folder cursor: `{ [path]: { validity, lastUid } }`, serialised in `message_channel.sync_cursor`. */
type FolderCursor = Record<string, { validity: string; lastUid: number }>;

const ARCHIVE_ROLES = ['\\Archive', '\\All'];

// Unit separator: Postgres text cannot hold NUL. Refs are `<folder><SEP><uid>`, self-contained across folders.
const SEP = String.fromCharCode(31);
export const imapRefId = (folder: string, uid: number): string => `${folder}${SEP}${uid}`;
const parseRef = (ref: MessageRef): { folder: string; uid: number } => {
  const [folder, uid] = ref.id.split(SEP);
  return { folder: folder!, uid: Number(uid) };
};

export class ImapDriver implements MailDriver {
  constructor(private readonly p: ImapSmtpParams) {}

  private client(): ImapFlow {
    const { imap } = this.p;
    return new ImapFlow({
      host: imap.host,
      port: imap.port,
      secure: imap.secure,
      auth: { user: imap.user, pass: imap.pass },
      logger: false,
      tls: imap.allowSelfSigned ? { rejectUnauthorized: false } : undefined,
    });
  }

  private async withClient<T>(fn: (c: ImapFlow) => Promise<T>): Promise<T> {
    const c = this.client();
    try {
      await c.connect();
    } catch (e) {
      if ((e as { authenticationFailed?: boolean }).authenticationFailed) throw new AuthError('IMAP authentication failed');
      throw e;
    }
    try {
      return await fn(c);
    } finally {
      await c.logout().catch(() => undefined);
    }
  }

  async listFolders(): Promise<RemoteFolder[]> {
    return this.withClient(async (c) => {
      const boxes = await c.list();
      return boxes
        .filter((b) => !b.flags.has('\\Noselect'))
        .map((b) => ({ externalId: b.path, name: b.name, role: b.specialUse ?? (b.path.toUpperCase() === 'INBOX' ? '\\Inbox' : null) }));
    });
  }

  /** Verifies IMAP login, folder listing and SMTP auth without storing anything. */
  async testConnection(): Promise<{ imap: true; smtp: true; folders: number }> {
    const folders = await this.listFolders();
    const t = createTransport({ ...this.smtpOptions() });
    try {
      await t.verify();
    } catch (e) {
      if ((e as { responseCode?: number }).responseCode === 535) throw new AuthError('SMTP authentication failed');
      throw e;
    } finally {
      t.close();
    }
    return { imap: true, smtp: true, folders: folders.length };
  }

  async list(cursor: string | null, folders: string[] | null, limit: number): Promise<ListResult> {
    const prev: FolderCursor = cursor ? (JSON.parse(cursor) as FolderCursor) : {};
    return this.withClient(async (c) => {
      const targets = folders ?? (await c.list()).filter((b) => !b.flags.has('\\Noselect')).map((b) => b.path);
      const next: FolderCursor = { ...prev };
      const refs: MessageRef[] = [];
      for (const path of targets) {
        const lock = await c.getMailboxLock(path);
        try {
          const box = c.mailbox;
          if (!box) continue;
          const validity = String(box.uidValidity);
          const known = prev[path];
          const from = known && known.validity === validity ? known.lastUid + 1 : 1;
          let maxUid = known && known.validity === validity ? known.lastUid : 0;
          const found = (await c.search({ uid: `${from}:*` }, { uid: true })) || [];
          // `N:*` always returns the last message even when N is past the end; filter it out.
          for (const uid of found.filter((u) => u >= from).slice(0, Math.max(0, limit - refs.length))) {
            refs.push({ id: imapRefId(path, uid), folder: path });
            maxUid = Math.max(maxUid, uid);
          }
          next[path] = { validity, lastUid: maxUid };
        } finally {
          lock.release();
        }
        if (refs.length >= limit) break;
      }
      return { refs, cursor: JSON.stringify(next) };
    });
  }

  async fetch(refs: MessageRef[]): Promise<ParsedMessage[]> {
    const byFolder = new Map<string, number[]>();
    for (const r of refs) {
      const { folder, uid } = parseRef(r);
      byFolder.set(folder, [...(byFolder.get(folder) ?? []), uid]);
    }
    return this.withClient(async (c) => {
      const out: ParsedMessage[] = [];
      for (const [folder, uids] of byFolder) {
        const lock = await c.getMailboxLock(folder);
        try {
          for await (const m of c.fetch(uids.join(','), { uid: true, source: true, flags: true }, { uid: true })) {
            if (!m.source) continue;
            out.push(await parseMime(m.source, imapRefId(folder, m.uid), { folderExternalId: folder, isRead: m.flags?.has('\\Seen') ?? false }));
          }
        } finally {
          lock.release();
        }
      }
      return out;
    });
  }

  async setRead(ref: MessageRef, read: boolean): Promise<void> {
    const { folder, uid } = parseRef(ref);
    await this.withClient(async (c) => {
      const lock = await c.getMailboxLock(folder);
      try {
        if (read) await c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
        else await c.messageFlagsRemove(String(uid), ['\\Seen'], { uid: true });
      } finally {
        lock.release();
      }
    });
  }

  async archive(ref: MessageRef): Promise<void> {
    const { folder, uid } = parseRef(ref);
    await this.withClient(async (c) => {
      const boxes = await c.list();
      const target = boxes.find((b) => b.specialUse && ARCHIVE_ROLES.includes(b.specialUse)) ?? boxes.find((b) => /^archive$/i.test(b.name));
      if (!target) throw new Error('No archive folder on this account');
      const lock = await c.getMailboxLock(folder);
      try {
        await c.messageMove(String(uid), target.path, { uid: true });
      } finally {
        lock.release();
      }
    });
  }

  private smtpOptions() {
    const { smtp } = this.p;
    return {
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: { user: smtp.user, pass: smtp.pass },
      tls: smtp.allowSelfSigned ? { rejectUnauthorized: false } : undefined,
    };
  }

  async send(message: MailerMessage, _raw: Buffer): Promise<SentMessage> {
    const t = createTransport(this.smtpOptions());
    try {
      const info = await t.sendMail(toNodemailer(message, this.p.smtp.user));
      return { providerMessageId: info.messageId, headerMessageId: info.messageId.replace(/^<|>$/g, '') };
    } finally {
      t.close();
    }
  }
}
