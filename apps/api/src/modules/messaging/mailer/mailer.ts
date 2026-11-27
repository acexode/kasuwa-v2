import { createTransport, type Transporter } from 'nodemailer';

/**
 * The platform `Mailer` contract. S2 (report delivery) and S5 (send-email action) code against this
 * type; the implementation is bound to the `MAILER` token. Keep it stable.
 *
 *   await mailer.send({ to: 'a@b.com', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' })
 *
 * Drivers: `smtp` (MAIL_SMTP_URL, e.g. smtp://user:pass@host:587) and `log` (in-memory, for dev/tests).
 * Select with MAIL_DRIVER; MAIL_FROM is the default sender.
 */
export type MailAddress = string | { email: string; name?: string };

export type MailAttachment = {
  filename: string;
  content: Buffer | string;
  contentType?: string;
  /** Content-ID, for inline images referenced as `cid:` in the HTML. */
  cid?: string;
};

export type MailerMessage = {
  from?: MailAddress;
  to: MailAddress | MailAddress[];
  cc?: MailAddress | MailAddress[];
  bcc?: MailAddress | MailAddress[];
  replyTo?: MailAddress;
  subject: string;
  html?: string;
  text?: string;
  attachments?: MailAttachment[];
  headers?: Record<string, string>;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
};

export type MailerResult = { messageId: string; accepted: string[]; rejected: string[] };

export type Mailer = {
  send(message: MailerMessage): Promise<MailerResult>;
};

export const MAILER = Symbol('MAILER');

const fmt = (a: MailAddress): string => (typeof a === 'string' ? a : a.name ? `"${a.name.replace(/"/g, '')}" <${a.email}>` : a.email);
const fmtList = (a: MailAddress | MailAddress[] | undefined): string[] | undefined => (a === undefined ? undefined : (Array.isArray(a) ? a : [a]).map(fmt));

export function toNodemailer(m: MailerMessage, defaultFrom?: string) {
  return {
    from: m.from ? fmt(m.from) : defaultFrom,
    to: fmtList(m.to),
    cc: fmtList(m.cc),
    bcc: fmtList(m.bcc),
    replyTo: m.replyTo ? fmt(m.replyTo) : undefined,
    subject: m.subject,
    html: m.html,
    text: m.text,
    attachments: m.attachments?.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType, cid: a.cid })),
    headers: m.headers,
    messageId: m.messageId,
    inReplyTo: m.inReplyTo,
    references: m.references,
  };
}

export class SmtpMailer implements Mailer {
  constructor(
    private readonly transport: Transporter,
    private readonly defaultFrom: string,
  ) {}

  async send(message: MailerMessage): Promise<MailerResult> {
    const info = await this.transport.sendMail(toNodemailer(message, this.defaultFrom));
    return { messageId: info.messageId, accepted: (info.accepted ?? []).map(String), rejected: (info.rejected ?? []).map(String) };
  }
}

/** Keeps sent messages in memory (and optionally logs them). Used in dev and tests. */
export class LogMailer implements Mailer {
  readonly sent: MailerMessage[] = [];

  constructor(private readonly log: (line: string) => void = () => undefined) {}

  async send(message: MailerMessage): Promise<MailerResult> {
    this.sent.push(message);
    const to = (Array.isArray(message.to) ? message.to : [message.to]).map(fmt);
    this.log(`[mail] to=${to.join(',')} subject=${message.subject}`);
    return { messageId: message.messageId ?? `<log-${this.sent.length}@kasuwa.local>`, accepted: to, rejected: [] };
  }
}

export function createMailer(env: NodeJS.ProcessEnv = process.env): Mailer {
  const from = env.MAIL_FROM ?? 'Kasuwa <no-reply@kasuwa.local>';
  if ((env.MAIL_DRIVER ?? (env.MAIL_SMTP_URL ? 'smtp' : 'log')) === 'smtp') {
    if (!env.MAIL_SMTP_URL) throw new Error('MAIL_DRIVER=smtp requires MAIL_SMTP_URL');
    return new SmtpMailer(createTransport(env.MAIL_SMTP_URL), from);
  }
  return new LogMailer((l) => process.stdout.write(`${l}\n`));
}
