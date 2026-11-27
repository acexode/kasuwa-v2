import type { MailerMessage } from '../mailer/mailer';
import type { ParsedMessage } from '../parse';

export type RemoteFolder = { externalId: string; name: string; role: string | null };
export type MessageRef = { id: string; folder?: string };

export type ListResult = {
  refs: MessageRef[];
  /** High-water mark to persist after a successful import. */
  cursor: string | null;
  /** True when the provider reports a full resync is needed (expired history id, UIDVALIDITY change). */
  resetRequired?: boolean;
};

export type SentMessage = { providerMessageId: string; headerMessageId: string | null; providerThreadId?: string | null };

/** Thrown by drivers when credentials are rejected; the sync service marks the account as auth-failed. */
export class AuthError extends Error {}
/** Thrown on 429 / provider throttling; carries the delay the provider asked for. */
export class ThrottleError extends Error {
  constructor(message: string, readonly retryAfterMs: number) {
    super(message);
  }
}

/** One implementation per provider. All network I/O lives behind this interface. */
export type MailDriver = {
  listFolders(): Promise<RemoteFolder[]>;
  /** Lists new messages since `cursor` (null = initial sync) in the given folders (null = all). */
  list(cursor: string | null, folders: string[] | null, limit: number): Promise<ListResult>;
  fetch(refs: MessageRef[]): Promise<ParsedMessage[]>;
  /** Write-back of read and archive state. */
  setRead(ref: MessageRef, read: boolean): Promise<void>;
  archive(ref: MessageRef): Promise<void>;
  send(message: MailerMessage, raw: Buffer): Promise<SentMessage>;
  /** Push notifications: returns the subscription id and expiry, or null if the provider has none. */
  subscribe?(webhookUrl: string): Promise<{ id: string; expiresAt: Date } | null>;
  renewSubscription?(id: string): Promise<{ id: string; expiresAt: Date }>;
};
