import { Injectable, Logger } from '@nestjs/common';

export type MailAttachment = { filename: string; content: Buffer; contentType: string };
export type MailMessage = { to: string[]; subject: string; text: string; attachments?: MailAttachment[] };

/** Outbound mail port. S6 provides the real implementation by overriding the `MAILER` provider. */
export type Mailer = { send(msg: MailMessage): Promise<void> };
export const MAILER = Symbol('MAILER');

/** Dev/test driver: logs and keeps the messages in memory. */
@Injectable()
export class LogMailer implements Mailer {
  private readonly log = new Logger('Mailer');
  readonly sent: MailMessage[] = [];

  async send(msg: MailMessage): Promise<void> {
    this.sent.push(msg);
    this.log.log(`mail to ${msg.to.join(', ')}: ${msg.subject} (${msg.attachments?.map((a) => `${a.filename} ${a.content.length}B`).join(', ') ?? 'no attachments'})`);
  }
}
