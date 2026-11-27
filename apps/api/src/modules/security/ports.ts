import { Injectable, Logger } from '@nestjs/common';

/** Outbound SMS. Real drivers (Termii, Africa's Talking, Twilio) implement this and replace the log driver. */
export abstract class SmsSender {
  abstract send(to: string, text: string): Promise<void>;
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
