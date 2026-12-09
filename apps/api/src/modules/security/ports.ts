import { Injectable, Logger } from '@nestjs/common';

/** Outbound SMS. Real drivers (Termii, Africa's Talking, Twilio) implement this and replace the log driver. */
export abstract class SmsSender {
  abstract send(to: string, text: string, userId?: string): Promise<void>;
}

/** Sends a sign-in code through a workspace SMS provider. Returns false when the user's workspaces have none. */
export const WORKSPACE_SMS = Symbol('WORKSPACE_SMS');
export type WorkspaceSms = { send(userId: string, to: string, text: string): Promise<boolean> };

/** Real SMS through the workspace channel. Bare setups without the channel module keep the log sender (see SecurityModule). */
export class ChannelBackedSmsSender extends SmsSender {
  constructor(private readonly channel: WorkspaceSms) { super(); }
  async send(to: string, text: string, userId?: string): Promise<void> {
    if (userId && (await this.channel.send(userId, to, text))) return;
    throw new SmsUnavailableError();
  }
}

export class SmsUnavailableError extends Error {
  constructor() { super('SMS sign-in is not available: your workspace has no active SMS channel'); }
}

@Injectable()
export class LogSmsSender extends SmsSender {
  private readonly log = new Logger('Sms');
  /** Last messages, so tests and dev tooling can read codes. Bounded. */
  static readonly outbox: { to: string; text: string }[] = [];
  async send(to: string, text: string): Promise<void> {
    LogSmsSender.outbox.push({ to, text });
    if (LogSmsSender.outbox.length > 50) LogSmsSender.outbox.shift();
    this.log.log(`SMS to ${to.slice(0, 4)}***: ${text}`);
  }
}

/** Transactional email. Stream S6 supplies the real implementation. */
export abstract class Mailer {
  abstract send(msg: { to: string; subject: string; text: string }): Promise<void>;
}

@Injectable()
export class LogMailer extends Mailer {
  private readonly log = new Logger('Mailer');
  static readonly outbox: { to: string; subject: string; text: string }[] = [];
  async send(msg: { to: string; subject: string; text: string }): Promise<void> {
    LogMailer.outbox.push(msg);
    if (LogMailer.outbox.length > 50) LogMailer.outbox.shift();
    this.log.log(`mail to ${msg.to}: ${msg.subject}`);
  }
}
