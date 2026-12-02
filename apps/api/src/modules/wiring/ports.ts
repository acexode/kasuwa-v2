import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { uuidv7 } from '@kasuwa/shared';
import { DbService, row } from '../../core/db/db.service';
import { NIL_UUID, systemContext, type RequestContext } from '../../core/request-context/request-context';
import { AiAssistService } from '../ai/assist.service';
import { AiGateway } from '../ai/gateway/gateway.service';
import type { ViewsPort, WorkflowPort } from '../ai/ports';
import { AppsError } from '../apps/errors';
import type { AppAiPort, AppMessagingPort } from '../apps/ports';
import { FilesService } from '../files/files.service';
import { ImportService, type ChannelRow } from '../messaging/import.service';
import type { FileResolver } from '../messaging/composer.service';
import { MAILER, type MailAddress, type Mailer } from '../messaging/mailer/mailer';
import { SendingPolicyService } from '../messaging/sending-policy.service';
import { TransactionalMail } from '../messaging/transactional/transactional';
import { NotificationService, type EmailChannel, type WhatsappChannel } from '../notifications/notifications.service';
import { INVOICE_REMINDER_TEMPLATE } from '../billing-docs/reminder-schedule';
import type { InvoiceMessageResult, InvoiceMessenger } from '../billing-docs/invoice-messenger';
import { ChannelSendService } from '../channels/send.service';
import { BOOKING_CONFIRMATION_TEMPLATE, BOOKING_REMINDER_TEMPLATE, ensureStandardTemplates, NOTIFICATION_TEMPLATE, OPTIN_REQUEST_TEMPLATE } from '../channels/standard-templates';
import type { BookingMessageResult, BookingMessenger } from '../calendar/booking-messenger';
import type { OptinMessenger, OptinSendResult } from '../compliance/optin-messenger';
import { ViewService } from '../views/view.service';
import type { AiPort, MailerPort, NotificationPort, PortScope } from '../workflows/ports';
import { WorkflowsService } from '../workflows/workflows.service';

/** S5 `send_email` step -> the platform mailer (S6). */
@Injectable()
export class WorkflowMailerPort implements MailerPort {
  constructor(@Inject(MAILER) private readonly mailer: Mailer, @Optional() private readonly policy?: SendingPolicyService) {}

  /** With a tenant scope the workspace email rules apply: default sender and reply-to, verified sending domain, monthly email limit. */
  async send(msg: { to: string[]; subject: string; body: string; from?: string }, scope?: PortScope): Promise<{ messageId: string }> {
    let out: { from?: MailAddress; replyTo?: MailAddress } = { from: msg.from };
    if (scope && this.policy) {
      out = this.policy.withDefaults(out, await this.policy.forTenant(scope.tenantId));
      const gate = await this.policy.gate(scope.tenantId, out.from);
      if (!gate.ok) throw new Error(gate.detail);
    }
    const r = await this.mailer.send({ to: msg.to, subject: msg.subject, text: msg.body, from: out.from, replyTo: out.replyTo });
    if (!r.accepted.length && r.rejected.length) throw new Error(`Mail was rejected for ${r.rejected.join(', ')}`);
    if (scope) await this.policy?.recordSent(scope.tenantId, { source: 'workflow' });
    return { messageId: r.messageId };
  }
}

/** S5 `notify_member` step -> S4 notifications. */
@Injectable()
export class WorkflowNotificationPort implements NotificationPort {
  constructor(private readonly notifications: NotificationService) {}

  async notify(input: { memberId: string; title: string; body?: string; link?: string }, scope?: PortScope): Promise<void> {
    if (!scope) throw new Error('notify needs the tenant scope');
    await this.notifications.notify(scope.tenantId, { memberIds: [input.memberId], type: 'workflow.notification', title: input.title, body: input.body, link: input.link });
  }
}

/** S5 `ai_agent` / `ai_classify` steps -> S7 (the `ai.agent` and `ai.classify` descriptors). */
@Injectable()
export class WorkflowAiPort implements AiPort {
  constructor(private readonly assist: AiAssistService) {}

  async runAgent(input: { prompt: string; context: unknown; agentId?: string }, scope?: PortScope): Promise<unknown> {
    if (!input.agentId) throw new Error('ai_agent steps need an agentId');
    const ctx = scope?.ctx ?? (scope ? systemContext(scope.tenantId, { type: 'workflow', id: input.agentId }) : undefined);
    if (!ctx) throw new Error('ai_agent needs the tenant scope');
    return this.assist.actions['ai.agent'].run(ctx, { agentId: input.agentId, input: { prompt: input.prompt, context: input.context } });
  }

  async classify(input: { text: string; labels: string[] }, scope?: PortScope): Promise<{ label: string; confidence?: number }> {
    const ctx = scope?.ctx ?? (scope ? systemContext(scope.tenantId, { type: 'workflow', id: uuidv7() }) : undefined);
    if (!ctx) throw new Error('ai_classify needs the tenant scope');
    if (input.labels.length < 2) throw new Error('ai_classify needs at least two labels');
    const r = await this.assist.actions['ai.classify'].run(ctx, { text: input.text, options: input.labels });
    return { label: r.label ?? input.labels[0]! };
  }
}

/** S4 notification `email` channel -> S6 transactional mail (digest template, one item). */
@Injectable()
export class NotificationEmailChannel implements EmailChannel {
  private readonly log = new Logger('NotificationEmail');
  constructor(private readonly db: DbService, private readonly mail: TransactionalMail) {}

  async send(tenantId: string, memberId: string, n: { title: string; body: string; link?: string | null }): Promise<void> {
    const who = await this.db.withTenantTx(systemContext(tenantId), (tx) =>
      row<{ email: string; locale: string | null; workspace: string }>(tx, sql`
        select u.email, u.locale, t.name as workspace from tenant_member m join "user" u on u.id = m.user_id join tenant t on t.id = m.tenant_id where m.id = ${memberId}`),
    );
    if (!who) return;
    const base = (process.env.WEB_URL ?? 'http://localhost:3100').replace(/\/$/, '');
    const url = n.link ? (/^https?:/.test(n.link) ? n.link : `${base}${n.link}`) : base;
    await this.mail.send('digest', who.email, who.locale ?? undefined, { workspace: who.workspace, url, items: [{ title: n.title, body: n.body, url }] });
    this.log.debug(`emailed notification to member ${memberId}`);
  }
}

/** WhatsApp template variables cannot hold line breaks or long runs of spaces, and are length-limited. */
export const templateVariable = (v: string, max = 600): string => v.replace(/\s+/g, ' ').trim().slice(0, max) || '-';

/**
 * Notification `whatsapp` channel -> the member's own number (user.phone) through the workspace's WhatsApp account.
 * Sent as the approved "notification" template (title, body, link) so the 24-hour window never blocks it. Until that
 * template is approved on the number, it falls back to a plain message, which only lands inside an open window.
 */
@Injectable()
export class NotificationWhatsappChannel implements WhatsappChannel {
  private readonly log = new Logger('NotificationWhatsapp');
  constructor(private readonly db: DbService, private readonly sender: ChannelSendService) {}

  async send(tenantId: string, memberId: string, n: { title: string; body: string; link?: string | null }): Promise<void> {
    const ctx = systemContext(tenantId);
    const who = await this.db.withTenantTx(ctx, async (tx) => {
      await ensureStandardTemplates(tx, tenantId, [NOTIFICATION_TEMPLATE.name]);
      return row<{ phone: string | null; locale: string | null }>(tx, sql`select u.phone, u.locale from tenant_member m join "user" u on u.id = m.user_id where m.id = ${memberId}`);
    });
    if (!who?.phone) return;
    const base = (process.env.WEB_URL ?? 'http://localhost:3100').replace(/\/$/, '');
    const url = n.link ? (/^https?:/.test(n.link) ? n.link : `${base}${n.link}`) : base;
    const variables = [templateVariable(n.title, 120), templateVariable(n.body), url];
    const language = who.locale?.toLowerCase().startsWith('fr') ? 'fr' : 'en';
    const send = (lang: string) => this.sender.send(ctx, { channel: 'WHATSAPP', purpose: 'transactional', to: who.phone!, template: { name: NOTIFICATION_TEMPLATE.name, language: lang, variables }, sender: { type: 'SYSTEM' } });
    let r = await send(language);
    if (r.status === 'BLOCKED' && r.reason === 'TEMPLATE_NOT_APPROVED' && language !== 'en') r = await send('en');
    if (r.status === 'BLOCKED' && r.reason === 'TEMPLATE_NOT_APPROVED') {
      this.log.debug(`notification template not approved for tenant ${tenantId}; sending plain text`);
      await this.sender.send(ctx, { channel: 'WHATSAPP', purpose: 'transactional', to: who.phone, text: [n.title, n.body, n.link ? url : null].filter(Boolean).join('\n') });
    }
  }
}

/** Invoices and reminders to a customer: WhatsApp through approved templates (so they land outside the 24-hour window), email through the platform mailer. */
@Injectable()
export class InvoiceMessengerAdapter implements InvoiceMessenger {
  constructor(private readonly db: DbService, private readonly sender: ChannelSendService, @Inject(MAILER) private readonly mailer: Mailer) {}

  /** Lists the reminder template against each active WhatsApp number as PENDING, so admins see the exact text to submit for approval. Never overwrites a synced status. */
  private async ensureTemplates(tenantId: string): Promise<void> {
    await this.db.withTenantTx(systemContext(tenantId), (tx) => ensureStandardTemplates(tx, tenantId, [INVOICE_REMINDER_TEMPLATE.name]));
  }

  private result(r: Awaited<ReturnType<ChannelSendService['send']>>): InvoiceMessageResult {
    if (r.status === 'SENT') return { ok: true, messageId: r.messageId };
    return { ok: false, error: r.status === 'BLOCKED' ? `${r.reason}: ${r.detail}` : r.detail };
  }

  async whatsappTemplate(tenantId: string, m: { personId: string; language: string; variables: string[] }): Promise<InvoiceMessageResult> {
    await this.ensureTemplates(tenantId);
    const ctx = systemContext(tenantId);
    const send = (language: string) => this.sender.send(ctx, { channel: 'WHATSAPP', purpose: 'transactional', personId: m.personId, template: { name: INVOICE_REMINDER_TEMPLATE.name, language, variables: m.variables }, sender: { type: 'SYSTEM' } });
    let r = await send(m.language);
    if (r.status === 'BLOCKED' && r.reason === 'TEMPLATE_NOT_APPROVED' && m.language !== 'en') r = await send('en');
    return this.result(r);
  }

  async email(_tenantId: string, m: { to: string; subject: string; text: string }): Promise<InvoiceMessageResult> {
    try {
      const r = await this.mailer.send({ to: m.to, subject: m.subject, text: m.text });
      return !r.accepted.length && r.rejected.length ? { ok: false, error: `Mail was rejected for ${r.rejected.join(', ')}` } : { ok: true, messageId: r.messageId };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}

/** S6 composer attachments by platform file id -> S4 files. */
@Injectable()
export class FilesResolver implements FileResolver {
  constructor(private readonly files: FilesService) {}

  read(ctx: RequestContext, fileId: string): ReturnType<FileResolver['read']> {
    return this.files.read(ctx, fileId);
  }
}

/** S7 `run_workflow` tool -> S5: starts a run of the published version with `input` as the trigger payload. */
@Injectable()
export class AgentWorkflowPort implements WorkflowPort {
  constructor(private readonly db: DbService, private readonly workflows: WorkflowsService) {}

  async run(ctx: RequestContext, args: { workflowId: string; input?: Record<string, unknown> }): Promise<{ runId: string }> {
    const w = await this.db.withTenantTx(ctx, (tx) => row<{ active_version_id: string | null }>(tx, sql`select active_version_id from workflow where id = ${args.workflowId} and deleted_at is null`));
    if (!w) throw new Error('Workflow not found');
    if (!w.active_version_id) throw new Error('The workflow has no published version');
    const run = await this.workflows.startRun(ctx, args.workflowId, w.active_version_id, { ...(args.input ?? {}), source: 'ai' });
    return { runId: (run as { id: string }).id };
  }
}

/** S7 `create_view` tool -> S2 views. Private to the caller, so the VIEWS permission is not needed. */
@Injectable()
export class AgentViewsPort implements ViewsPort {
  constructor(private readonly db: DbService, private readonly views: ViewService) {}

  async createView(ctx: RequestContext, a: { object: string; name: string; filter?: unknown; sort?: unknown; fields?: string[] }): Promise<{ id: string }> {
    const meta = await this.db.withTenantTx(ctx, async (tx) => {
      const o = await row<{ id: string }>(tx, sql`select id from object_metadata where api_name = ${a.object} and is_active`);
      if (!o) return null;
      const fs = await Promise.all((a.fields ?? []).map((f) => row<{ id: string }>(tx, sql`select id from field_metadata where object_id = ${o.id} and api_name = ${f} and is_active`)));
      return { objectId: o.id, fieldIds: fs.filter((x): x is { id: string } => !!x).map((x) => x.id) };
    });
    if (!meta) throw new Error(`Unknown object ${a.object}`);
    const dir = (d: string | undefined): 'asc' | 'desc' => (d === 'desc' ? 'desc' : 'asc');
    const sorts = Array.isArray(a.sort)
      ? (a.sort as { field: string; dir?: string; direction?: string }[]).map((s) => ({ field: s.field, dir: dir(s.dir ?? s.direction) }))
      : typeof a.sort === 'string'
        ? a.sort.split(',').filter(Boolean).map((p) => ({ field: p.split(':')[0]!, dir: dir(p.split(':')[1]) }))
        : [];
    const v = await this.views.create(ctx, {
      objectId: meta.objectId, name: a.name, type: 'TABLE', visibility: 'PRIVATE',
      filter: (a.filter as Record<string, unknown> | undefined) ?? {}, sorts, groupBy: [], settings: {},
      fields: meta.fieldIds.length ? meta.fieldIds.map((fieldId, position) => ({ fieldId, position, isVisible: true })) : undefined,
    } as never);
    return { id: v.id };
  }
}

/** S8 `ctx.ai.complete` -> S7 gateway (policy, redaction, limits, usage and audit all apply). */
@Injectable()
export class GatewayAppAiPort implements AppAiPort {
  constructor(private readonly gateway: AiGateway) {}

  async complete(ctx: RequestContext, input: Parameters<AppAiPort['complete']>[1]): ReturnType<AppAiPort['complete']> {
    const r = await this.gateway.complete({
      ctx, purpose: 'app.complete', tier: input.tier === 'fast' ? 'fast' : 'smart', system: input.system,
      messages: [{ role: 'user', content: input.prompt }], maxTokens: input.maxTokens,
    });
    return { text: r.text, creditsUsed: r.credits };
  }
}

/**
 * S8 `ctx.messaging.ingest` -> S6. Email messages are imported into the S6 message store through the channel that owns
 * the receiving address; other channels (sms, whatsapp, ...) have no S6 store yet and are rejected with 501.
 */
@Injectable()
export class S6MessagingIngestPort implements AppMessagingPort {
  constructor(private readonly db: DbService, private readonly importer: ImportService) {}

  async ingest(ctx: RequestContext, installationId: string, m: Parameters<AppMessagingPort['ingest']>[2]): ReturnType<AppMessagingPort['ingest']> {
    if (m.channel !== 'email') throw new AppsError('not_available', `The ${m.channel} channel is not available on this deployment yet`, 501);
    const inbound = (m.direction ?? 'inbound') === 'inbound';
    const handle = (inbound ? m.to : m.from).trim().toLowerCase();
    return this.db.withTenantTx(ctx, async (tx) => {
      const ch = await row<ChannelRow>(tx, sql`select c.*, a.owner_member_id, a.aliases from message_channel c join connected_account a on a.id = c.connected_account_id
        where c.tenant_id = ${ctx.tenantId} and lower(c.handle) = ${handle} order by (c.type = 'shared_inbox') desc limit 1`);
      if (!ch) throw new AppsError('no_channel', `No mailbox is connected for ${handle}`, 422);
      const addr = (e: string) => ({ email: e.trim().toLowerCase(), name: '' });
      const out = await this.importer.importMessage(tx, ctx.actor, ch, {
        providerMessageId: m.externalId ?? `app:${installationId}:${uuidv7()}`, providerThreadId: null, headerMessageId: null, inReplyTo: null, references: [],
        subject: String((m.metadata as { subject?: string } | undefined)?.subject ?? ''), text: m.body, html: null,
        from: addr(m.from), to: [addr(m.to)], cc: [], bcc: [], sentAt: m.sentAt ? new Date(m.sentAt) : new Date(), headers: { 'x-kasuwa-app': installationId }, attachments: [],
      } as never, await this.importer.blocklistFor(tx, ctx.tenantId, ch.owner_member_id ?? NIL_UUID), null, true);
      if (!out.messageId) throw new AppsError('skipped', `Message was not imported (${out.reason ?? out.status})`, 422);
      return { messageId: out.messageId };
    });
  }
}

/** Booking confirmations and reminders to a guest's WhatsApp number, through approved templates (they land outside the 24-hour window). */
@Injectable()
export class BookingMessengerAdapter implements BookingMessenger {
  constructor(private readonly db: DbService, private readonly sender: ChannelSendService) {}

  async whatsapp(tenantId: string, m: { to: string; kind: 'confirmation' | 'reminder'; language: string; variables: string[] }): Promise<BookingMessageResult> {
    const tpl = m.kind === 'confirmation' ? BOOKING_CONFIRMATION_TEMPLATE : BOOKING_REMINDER_TEMPLATE;
    await this.db.withTenantTx(systemContext(tenantId), (tx) => ensureStandardTemplates(tx, tenantId, [tpl.name]));
    const ctx = systemContext(tenantId);
    const send = (language: string) => this.sender.send(ctx, { channel: 'WHATSAPP', purpose: 'transactional', to: m.to, template: { name: tpl.name, language, variables: m.variables }, sender: { type: 'SYSTEM' } });
    let r = await send(m.language);
    if (r.status === 'BLOCKED' && r.reason === 'TEMPLATE_NOT_APPROVED' && m.language !== 'en') r = await send('en');
    if (r.status === 'SENT') return { ok: true };
    return { ok: false, error: r.status === 'BLOCKED' ? `${r.reason}: ${r.detail}` : r.detail };
  }
}

/** Opt-in requests: a plain email, a plain SMS, or the approved WhatsApp template (a business-initiated message needs one). */
@Injectable()
export class OptinMessengerAdapter implements OptinMessenger {
  constructor(private readonly db: DbService, private readonly sender: ChannelSendService, @Inject(MAILER) private readonly mailer: Mailer) {}

  async send(tenantId: string, m: { channel: 'EMAIL' | 'SMS' | 'WHATSAPP'; to: string; firstName: string; business: string; link: string }): Promise<OptinSendResult> {
    const text = `Hello ${m.firstName}, ${m.business || 'we'} would like your permission to send you updates. To agree, confirm here: ${m.link}
If this was not you, you can ignore this message.`;
    if (m.channel === 'EMAIL') {
      try {
        const r = await this.mailer.send({ to: m.to, subject: `Please confirm: updates from ${m.business || 'us'}`, text });
        return !r.accepted.length && r.rejected.length ? { ok: false, error: `Mail was rejected for ${r.rejected.join(', ')}` } : { ok: true };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    }
    const ctx = systemContext(tenantId);
    let r;
    if (m.channel === 'WHATSAPP') {
      await this.db.withTenantTx(ctx, (tx) => ensureStandardTemplates(tx, tenantId, [OPTIN_REQUEST_TEMPLATE.name]));
      const variables = [m.firstName, m.business || 'We', m.link];
      r = await this.sender.send(ctx, { channel: 'WHATSAPP', purpose: 'transactional', to: m.to, template: { name: OPTIN_REQUEST_TEMPLATE.name, language: 'en', variables }, sender: { type: 'SYSTEM' } });
    } else {
      r = await this.sender.send(ctx, { channel: 'SMS', purpose: 'transactional', to: m.to, text, sender: { type: 'SYSTEM' } });
    }
    if (r.status === 'SENT') return { ok: true };
    return { ok: false, error: r.status === 'BLOCKED' ? `${r.reason}: ${r.detail}` : r.detail };
  }
}
