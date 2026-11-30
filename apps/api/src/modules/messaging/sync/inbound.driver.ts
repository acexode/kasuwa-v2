import type { Mailer, MailerMessage } from '../mailer/mailer';
import type { ParsedMessage } from '../parse';
import type { ListResult, MailDriver, SentMessage } from './driver';

/**
 * Shared inboxes receive through the inbound listener or webhooks (push only), so list/fetch are
 * empty. Replies go out through the platform Mailer, with the team address as the sender.
 */
export class InboundDriver implements MailDriver {
  constructor(private readonly mailer: () => Mailer) {}

  async listFolders() {
    return [];
  }

  async list(): Promise<ListResult> {
    return { refs: [], cursor: null };
  }

  async fetch(): Promise<ParsedMessage[]> {
    return [];
  }

  async setRead(): Promise<void> {}

  async archive(): Promise<void> {}

  async send(message: MailerMessage): Promise<SentMessage> {
    const res = await this.mailer().send(message);
    const id = res.messageId.replace(/^<|>$/g, '');
    return { providerMessageId: id, headerMessageId: id };
  }
}
