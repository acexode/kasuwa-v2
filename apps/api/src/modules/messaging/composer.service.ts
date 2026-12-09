import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import MailComposer from 'nodemailer/lib/mail-composer';
import { DbService, row, rows } from '../../core/db/db.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { AccountsService, type AccountRow } from '../connected-accounts/accounts.service';
import { emailDomain, isValidEmail, normalizeEmail } from '../mail-common/addresses';
import { json } from '../mail-common/sql';
import { ImportService, type ChannelRow } from './import.service';
import type { MailAttachment, MailerMessage } from './mailer/mailer';
import { renderMergeFields, type MergeContext } from './merge-fields';
import type { ParsedMessage } from './parse';
import { DriverFactory } from './sync/driver-factory';
import { SendingPolicyService } from './sending-policy.service';
import { TrackingService } from './tracking.service';

/** Resolves a platform file (S4) to bytes. Bound to FILE_RESOLVER when the files module is available. */
export type FileResolver = { read(ctx: RequestContext, fileId: string): Promise<{ filename: string; contentType: string; content: Buffer }> };
export const FILE_RESOLVER = Symbol('FILE_RESOLVER');

export type AttachmentInput = { filename?: string; contentType?: string; contentBase64?: string; fileId?: string; cid?: string };

export type ComposeInput = {
  accountId: string;
  /** Sender address: the account handle or one of its aliases. */
  from?: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string;
  subject: string;
  html: string;
  text?: string;
  /** Our message id (not the RFC822 one) being replied to; drives threading headers. */
  replyToMessageId?: string;
  attachments?: AttachmentInput[];
  trackOpens?: boolean;
  trackClicks?: boolean;
  /** Merge-field context, e.g. `{ person: {...}, company: {...} }`. */
  mergeContext?: MergeContext;
  /** Extra records to link beyond the participants that match people. */
  links?: { object: string; recordId: string }[];
  scheduleAt?: string;
};

export type SendOutcome = { status: 'sent' | 'scheduled' | 'draft'; outboundId: string; messageId?: string };

const htmlToText = (html: string): string =>
  html.replace(/<(br|\/p|\/div|\/li)\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n').trim();

@Injectable()
export class ComposerService {
  constructor(
    private readonly db: DbService,
    private readonly accounts: AccountsService,
    private readonly factory: DriverFactory,
    private readonly importer: ImportService,
    private readonly tracking: TrackingService,
    @Optional() @Inject(FILE_RESOLVER) private readonly files?: FileResolver,
    @Optional() private readonly policy?: SendingPolicyService,
  ) {}

  async saveDraft(ctx: RequestContext, input: ComposeInput, id?: string): Promise<{ id: string }> {
    await this.requireAccount(ctx, input.accountId);
    return this.db.withTenantTx(ctx, async (tx) => {
      if (id) {
        await tx.execute(sql`update outbound_email set payload = ${json(input)}, updated_at = now() where id = ${id} and tenant_id = ${ctx.tenantId} and status = 'draft'`);
        return { id };
      }
      const r = await row<{ id: string }>(tx, sql`insert into outbound_email (tenant_id, account_id, member_id, status, payload) values (${ctx.tenantId}, ${input.accountId}, ${ctx.memberId}, 'draft', ${json(input)}) returning id`);
      return { id: r!.id };
    });
  }

  async listDrafts(ctx: RequestContext): Promise<{ id: string; status: string; payload: ComposeInput; scheduled_at: string | null }[]> {
    return this.db.withTenantTx(ctx, (tx) =>
      rows(tx, sql`select id, status, payload, scheduled_at from outbound_email where tenant_id = ${ctx.tenantId} and member_id = ${ctx.memberId} and status in ('draft', 'scheduled') order by updated_at desc`),
    );
  }

  async deleteDraft(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from outbound_email where id = ${id} and tenant_id = ${ctx.tenantId} and member_id = ${ctx.memberId} and status in ('draft', 'scheduled')`));
  }

  private async requireAccount(ctx: RequestContext, accountId: string): Promise<AccountRow> {
    const account = await this.accounts.get(ctx, accountId);
    if (!account) throw new Error('Account not found');
    return account;
  }

  /** Sends now, or queues when `scheduleAt` is in the future. */
  async send(ctx: RequestContext, input: ComposeInput, draftId?: string): Promise<SendOutcome> {
    await this.requireAccount(ctx, input.accountId);
    this.validate(input);
    if (input.scheduleAt && new Date(input.scheduleAt).getTime() > Date.now()) {
      const id = await this.db.withTenantTx(ctx, async (tx) => {
        if (draftId) {
          await tx.execute(sql`update outbound_email set status = 'scheduled', scheduled_at = ${input.scheduleAt}, payload = ${json(input)}, track_opens = ${!!input.trackOpens}, track_clicks = ${!!input.trackClicks} where id = ${draftId}`);
          return draftId;
        }
        const r = await row<{ id: string }>(tx, sql`insert into outbound_email (tenant_id, account_id, member_id, status, payload, scheduled_at, track_opens, track_clicks)
          values (${ctx.tenantId}, ${input.accountId}, ${ctx.memberId}, 'scheduled', ${json(input)}, ${input.scheduleAt}, ${!!input.trackOpens}, ${!!input.trackClicks}) returning id`);
        return r!.id;
      });
      return { status: 'scheduled', outboundId: id };
    }
    return this.deliver(ctx, input, draftId);
  }

  private validate(input: ComposeInput): void {
    const all = [...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])];
    if (!input.to.length) throw new Error('At least one recipient is required');
    const bad = all.find((a) => !isValidEmail(a));
    if (bad) throw new Error(`Invalid recipient address: ${bad}`);
  }

  private async deliver(ctx: RequestContext, input: ComposeInput, draftId?: string): Promise<SendOutcome> {
    const account = await this.requireAccount(ctx, input.accountId);
    const sender = normalizeEmail(input.from ?? account.handle);
    if (sender !== normalizeEmail(account.handle) && !account.aliases.map(normalizeEmail).includes(sender)) {
      throw new Error(`"${sender}" is not an address of this account`);
    }
    const outboundId = draftId ?? (await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<{ id: string }>(tx, sql`insert into outbound_email (tenant_id, account_id, member_id, status, payload) values (${ctx.tenantId}, ${account.id}, ${ctx.memberId}, 'sending', ${json(input)}) returning id`);
      return r!.id;
    }));
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update outbound_email set status = 'sending' where id = ${outboundId}`));

    try {
      // Threading headers from the message being replied to.
      let inReplyTo: string | undefined;
      let references: string[] = [];
      if (input.replyToMessageId) {
        const parent = await this.db.withTenantTx(ctx, (tx) => row<{ header_message_id: string | null; refs: string[] }>(tx, sql`select header_message_id, refs from message where id = ${input.replyToMessageId} and tenant_id = ${ctx.tenantId}`));
        if (parent?.header_message_id) {
          inReplyTo = `<${parent.header_message_id}>`;
          references = [...parent.refs.map((r) => `<${r}>`), inReplyTo];
        }
      }

      const mc = input.mergeContext ?? {};
      const subject = renderMergeFields(input.subject, mc);
      let html = renderMergeFields(input.html, mc, { html: false });
      const headerId = `${randomUUID()}@${emailDomain(sender) || 'kasuwa.local'}`;

      const attachments = await this.resolveAttachments(ctx, input.attachments ?? []);
      // A workspace that turned tracking off in Sending settings is never tracked, whatever the compose box asks for.
      const ws = this.policy ? await this.policy.forTenant(ctx.tenantId) : null;
      const instrumented = await this.db.withTenantTx(ctx, (tx) =>
        this.tracking.instrument(tx, { tenantId: ctx.tenantId }, html, { opens: !!input.trackOpens && (ws?.trackOpens ?? true), clicks: !!input.trackClicks && (ws?.trackClicks ?? true) }),
      );
      html = instrumented.html;

      const message: MailerMessage = {
        from: sender, to: input.to, cc: input.cc, bcc: input.bcc, replyTo: input.replyTo, subject, html,
        text: input.text ? renderMergeFields(input.text, mc) : htmlToText(html), attachments,
        messageId: `<${headerId}>`, inReplyTo, references: references.length ? references : undefined,
      };
      const raw = await buildMime(message);
      const driver = this.factory.mail(ctx, account);
      const sent = await driver.send(message, raw);

      // Persist the sent message through the same import path (filters bypassed: we sent it).
      const msgId = await this.db.withTenantTx(ctx, async (tx) => {
        const ch = await row<ChannelRow>(
          tx,
          sql`select c.*, a.owner_member_id, a.aliases from message_channel c join connected_account a on a.id = c.connected_account_id where c.connected_account_id = ${account.id} order by c.created_at limit 1`,
        );
        if (!ch) throw new Error('Account has no mail channel');
        const parsed: ParsedMessage = {
          providerMessageId: sent.providerMessageId, providerThreadId: sent.providerThreadId ?? null, headerMessageId: sent.headerMessageId ?? headerId,
          inReplyTo: inReplyTo?.replace(/^<|>$/g, '') ?? null, references: references.map((r) => r.replace(/^<|>$/g, '')), subject, text: message.text ?? '', html,
          from: { email: sender, name: null }, to: input.to.map((email) => ({ email: normalizeEmail(email), name: null })),
          cc: (input.cc ?? []).map((email) => ({ email: normalizeEmail(email), name: null })), bcc: (input.bcc ?? []).map((email) => ({ email: normalizeEmail(email), name: null })),
          sentAt: new Date(), headers: {}, attachments: attachments.map((a) => ({ filename: a.filename, contentType: a.contentType ?? 'application/octet-stream', size: Buffer.byteLength(a.content), contentId: a.cid })), isRead: true,
        };
        const out = await this.importer.importMessage(tx, ctx.actor, ch, parsed, [], null, true);
        if (!out.messageId) throw new Error('Sent message was not persisted');
        await this.tracking.attach(tx, instrumented.codes, out.messageId);
        for (const l of input.links ?? []) {
          await tx.execute(sql`insert into message_record_link (tenant_id, message_id, object, record_id) values (${ctx.tenantId}, ${out.messageId}, ${l.object}, ${l.recordId}) on conflict do nothing`);
        }
        await tx.execute(sql`update outbound_email set status = 'sent', message_id = ${out.messageId}, error = null, updated_at = now() where id = ${outboundId}`);
        return out.messageId;
      });
      return { status: 'sent', outboundId, messageId: msgId };
    } catch (e) {
      await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update outbound_email set status = 'failed', error = ${(e as Error).message.slice(0, 500)} where id = ${outboundId}`));
      throw e;
    }
  }

  private async resolveAttachments(ctx: RequestContext, inputs: AttachmentInput[]): Promise<MailAttachment[]> {
    const out: MailAttachment[] = [];
    for (const a of inputs) {
      if (a.fileId) {
        if (!this.files) throw new Error('File attachments are unavailable: no file resolver is registered');
        const f = await this.files.read(ctx, a.fileId);
        out.push({ filename: a.filename ?? f.filename, contentType: a.contentType ?? f.contentType, content: f.content, cid: a.cid });
      } else if (a.contentBase64) {
        out.push({ filename: a.filename ?? 'attachment', contentType: a.contentType, content: Buffer.from(a.contentBase64, 'base64'), cid: a.cid });
      }
    }
    return out;
  }

  /** Cron: sends scheduled mail that is due. Failures stay on the row and do not block others. */
  async dispatchDue(tenantId: string): Promise<{ sent: number; failed: number }> {
    const sys = systemContext(tenantId);
    const due = await this.db.withTenantTx(sys, (tx) =>
      rows<{ id: string; member_id: string | null; payload: ComposeInput }>(tx, sql`select id, member_id, payload from outbound_email where tenant_id = ${tenantId} and status = 'scheduled' and scheduled_at <= now() order by scheduled_at limit 50`),
    );
    let sent = 0;
    let failed = 0;
    for (const d of due) {
      const ctx = { ...sys, memberId: d.member_id };
      try {
        await this.deliver(ctx, d.payload, d.id);
        sent++;
      } catch {
        failed++;
      }
    }
    return { sent, failed };
  }
}

export function buildMime(m: MailerMessage): Promise<Buffer> {
  const fmt = (a: MailerMessage['to']) => (Array.isArray(a) ? a : [a]).map((x) => (typeof x === 'string' ? x : x.name ? `"${x.name}" <${x.email}>` : x.email));
  const composer = new MailComposer({
    from: typeof m.from === 'string' ? m.from : m.from?.email, to: fmt(m.to), cc: m.cc ? fmt(m.cc) : undefined, bcc: m.bcc ? fmt(m.bcc) : undefined,
    replyTo: typeof m.replyTo === 'string' ? m.replyTo : m.replyTo?.email, subject: m.subject, html: m.html, text: m.text,
    attachments: m.attachments?.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType, cid: a.cid })),
    messageId: m.messageId, inReplyTo: m.inReplyTo, references: m.references, headers: m.headers,
  });
  return new Promise((resolve, reject) => composer.compile().build((err, buf) => (err ? reject(err) : resolve(buf))));
}
