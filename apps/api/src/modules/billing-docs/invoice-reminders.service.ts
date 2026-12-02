import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit, Optional } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { conflict, notFound, unprocessable } from '../../core/http/problem';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { CommerceSettingsService } from '../catalog/commerce-settings.service';
import { formatMoney } from '../quotes/render';
import { writeTimeline } from '../workflows/timeline';
import { INVOICE_MESSENGER, type InvoiceMessageResult, type InvoiceMessenger } from './invoice-messenger';
import { invoiceEmail, messageLocale, reminderEmail, templateLanguage, type MessageLocale, type ReminderCopy } from './invoice-messages';
import { dueNow, type PlanInput, type ReminderChannel, type ReminderStep } from './reminder-schedule';
import { QUEUE_JOB_DEFAULTS } from '../../core/queue-defaults';

export const INVOICE_REMINDER_QUEUE = 'w16b-invoice-reminders';
/** Hourly: send times are on the hour in the workspace time zone. */
const SCHEDULE = { pattern: '10 * * * *' } as const;

type Target = {
  id: string; number: string; token: string; currency: string; dueDate: string; issueDate: string | null; balanceMinor: string; contactId: string | null;
  contactName: string | null; email: string | null; company: string | null;
};

const dayLabel = (iso: string, locale: MessageLocale): string => new Intl.DateTimeFormat(locale === 'fr' ? 'fr' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));

/** Sends the automatic invoice reminders and the manual "send invoice" message. Stops by itself: only issued or part-paid invoices with a balance are looked at. */
@Injectable()
export class InvoiceRemindersService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('InvoiceReminders');
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    private readonly workers: WorkerRegistry,
    private readonly redis: RedisService,
    private readonly db: DbService,
    private readonly settings: CommerceSettingsService,
    @Optional() @Inject(INVOICE_MESSENGER) private readonly messenger?: InvoiceMessenger,
  ) {}

  onModuleInit(): void {
    this.workers.register({ name: INVOICE_REMINDER_QUEUE, start: () => this.start(), stop: () => this.stop() });
  }

  async start(): Promise<void> {
    if (this.worker) return;
    const connection = this.redis.options;
    this.queue = new Queue(INVOICE_REMINDER_QUEUE, { connection, defaultJobOptions: QUEUE_JOB_DEFAULTS });
    await this.queue.upsertJobScheduler('remind', SCHEDULE, { name: 'remind' });
    this.worker = new Worker(INVOICE_REMINDER_QUEUE, () => this.runAll().then(() => undefined), { connection, concurrency: 1 });
    this.worker.on('error', (e) => this.log.error(e.message));
  }

  async stop(): Promise<void> {
    const [w, q] = [this.worker, this.queue];
    this.worker = undefined;
    this.queue = undefined;
    await w?.close();
    await q?.close();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.stop();
  }

  async runAll(now = new Date()): Promise<number> {
    let sent = 0;
    const tenants = await rows<{ id: string }>(this.db.ownerDb, sql`select id from tenant where status = 'active'`);
    for (const t of tenants) {
      try {
        sent += await this.runTenant(t.id, now);
      } catch (e) {
        this.log.warn(`invoice reminders failed for tenant ${t.id}: ${(e as Error).message}`);
      }
    }
    return sent;
  }

  private async tenantInfo(tenantId: string): Promise<{ name: string; locale: MessageLocale; timeZone: string }> {
    const t = await row<{ name: string; locale: string; tz: string }>(this.db.ownerDb, sql`select name, default_locale as locale, default_time_zone as tz from tenant where id = ${tenantId}`);
    return { name: t?.name ?? '', locale: messageLocale(t?.locale), timeZone: t?.tz ?? 'UTC' };
  }

  private targets(tx: Tx, where: ReturnType<typeof sql>): Promise<Target[]> {
    return rows<Target>(tx, sql`
      select i.id, i.invoice_number as number, i.public_token as token, i.currency, i.due_date::text as "dueDate", i.issue_date::text as "issueDate", coalesce(i.balance_due->>'amountMinor', '0') as "balanceMinor",
        i.contact_id as "contactId", nullif(trim(concat_ws(' ', p.name->>'firstName', p.name->>'lastName')), '') as "contactName", p.emails->>'primaryEmail' as email, c.name as company
      from invoice i left join person p on p.id = i.contact_id left join company c on c.id = i.company_id
      where i.deleted_at is null and i.kind = 'INVOICE' and i.public_token is not null ${where}`);
  }

  private copy(t: Target, who: { name: string; locale: MessageLocale }, link: string): ReminderCopy {
    return {
      name: (t.contactName ?? t.company ?? '').split(' ')[0] || (who.locale === 'fr' ? 'client' : 'there'), number: t.number, amount: formatMoney(t.balanceMinor, t.currency),
      dueDate: dayLabel(t.dueDate, who.locale), link, company: who.name,
    };
  }

  private async deliver(tenantId: string, channel: ReminderChannel, t: Target, c: ReminderCopy, locale: MessageLocale, kind: 'reminder' | 'invoice'): Promise<InvoiceMessageResult> {
    if (!this.messenger) return { ok: false, error: 'Messaging is not available' };
    if (channel === 'email') {
      if (!t.email) return { ok: false, error: 'The contact has no email address' };
      return this.messenger.email(tenantId, { to: t.email, ...(kind === 'reminder' ? reminderEmail(locale, c) : invoiceEmail(locale, c)) });
    }
    if (!t.contactId) return { ok: false, error: 'The invoice has no contact to message' };
    return this.messenger.whatsappTemplate(tenantId, { personId: t.contactId, language: templateLanguage(locale), variables: [c.name, c.number, c.amount, c.dueDate, c.link] });
  }

  private publicLink(token: string, extra: Record<string, string>): string {
    const base = (process.env.WEB_URL ?? 'http://localhost:3100').replace(/\/$/, '');
    const q = new URLSearchParams(extra).toString();
    return `${base}/i/${token}${q ? `?${q}` : ''}`;
  }

  /** Returns how many reminders were sent. Exposed for tests and manual runs. */
  async runTenant(tenantId: string, now = new Date()): Promise<number> {
    const ctx = systemContext(tenantId, { type: 'system', id: 'invoice-reminders' });
    const settings = await this.db.withTenantTx(ctx, (tx) => this.settings.get(tx));
    const schedule = settings.invoiceReminders;
    if (!schedule.enabled || !schedule.steps.length) return 0;
    const who = await this.tenantInfo(tenantId);
    const open = await this.db.withTenantTx(ctx, async (tx) => ({
      list: await this.targets(tx, sql`and i.status in ('ISSUED', 'PARTIALLY_PAID') and i.reminders_enabled and i.due_date is not null and coalesce((i.balance_due->>'amountMinor')::bigint, 0) > 0`),
      done: await rows<{ invoiceId: string; stepId: string }>(tx, sql`select invoice_id as "invoiceId", step_id as "stepId" from invoice_reminder`),
    }));
    const doneBy = new Map<string, Set<string>>();
    for (const d of open.done) (doneBy.get(d.invoiceId) ?? doneBy.set(d.invoiceId, new Set()).get(d.invoiceId)!).add(d.stepId);

    let sent = 0;
    for (const t of open.list) {
      const input: PlanInput = { schedule, dueDate: t.dueDate, issueDate: t.issueDate, sentStepIds: doneBy.get(t.id) ?? new Set(), timeZone: who.timeZone };
      const due = dueNow(input, now);
      if (!due.length) continue;
      const last = due[due.length - 1]!;
      for (const p of due.slice(0, -1)) await this.claim(ctx, t.id, p.step, p.at, 'skipped');
      try {
        if (await this.sendStep(ctx, t, who, last.step, last.at)) sent += 1;
      } catch (e) {
        this.log.warn(`reminder for invoice ${t.id} failed: ${(e as Error).message}`);
      }
    }
    return sent;
  }

  /** Reserves the (invoice, step) slot. Null when another run already took it. */
  private async claim(ctx: RequestContext, invoiceId: string, step: ReminderStep, at: Date, status: 'sending' | 'skipped'): Promise<string | null> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<{ id: string }>(tx, sql`insert into invoice_reminder (tenant_id, invoice_id, step_id, offset_days, channel, status, scheduled_for)
        values (${ctx.tenantId}, ${invoiceId}, ${step.id}, ${step.offsetDays}, ${step.channel}, ${status}, ${at.toISOString()}::timestamptz) on conflict (invoice_id, step_id) do nothing returning id`);
      return r?.id ?? null;
    });
  }

  private async sendStep(ctx: RequestContext, t: Target, who: { name: string; locale: MessageLocale }, step: ReminderStep, at: Date): Promise<boolean> {
    const id = await this.claim(ctx, t.id, step, at, 'sending');
    if (!id) return false;
    const c = this.copy(t, who, this.publicLink(t.token, { r: id, v: step.channel === 'whatsapp' ? 'w' : 'e' }));
    const res = await this.deliver(ctx.tenantId, step.channel, t, c, who.locale, 'reminder');
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update invoice_reminder set status = ${res.ok ? 'sent' : 'failed'}, sent_at = ${res.ok ? sql`now()` : null}, message_id = ${res.ok && step.channel === 'whatsapp' ? res.messageId ?? null : null}, error = ${res.ok ? null : res.error} where id = ${id}`);
      if (res.ok) await writeTimeline(tx, { ...ctx, userName: 'Automatic reminder' }, { name: 'invoice.reminder-sent', targetObject: 'invoice', targetId: t.id, properties: { channel: step.channel, number: t.number, auto: true, stepId: step.id, offsetDays: step.offsetDays, reminderId: id } });
    });
    return res.ok;
  }

  /** When the workspace sends invoices on issue, sends this one. Null when the setting is off. Never throws. */
  async autoSendOnIssue(ctx: RequestContext, invoiceId: string): Promise<{ sent: ReminderChannel[]; failed: { channel: ReminderChannel; error: string }[] } | null> {
    const cfg = (await this.db.withTenantTx(ctx, (tx) => this.settings.get(tx))).autoSendInvoices;
    if (!cfg.enabled) return null;
    try {
      return await this.sendInvoice(ctx, invoiceId, cfg.channels);
    } catch (e) {
      this.log.warn(`auto-send of invoice ${invoiceId} failed: ${(e as Error).message}`);
      return { sent: [], failed: cfg.channels.map((channel) => ({ channel, error: (e as Error).message })) };
    }
  }

  /** Sends the invoice itself on the chosen channels (the "..." menu action). Returns what went where. */
  async sendInvoice(ctx: RequestContext, invoiceId: string, channels: ReminderChannel[]): Promise<{ sent: ReminderChannel[]; failed: { channel: ReminderChannel; error: string }[] }> {
    const who = await this.tenantInfo(ctx.tenantId);
    const t = await this.db.withTenantTx(ctx, async (tx) => {
      const r = await this.targets(tx, sql`and i.id = ${invoiceId}`);
      return r[0];
    });
    if (!t) throw notFound('Invoice not found or not issued');
    if (!t.dueDate) throw unprocessable('The invoice has no due date');
    const st = await this.db.withTenantTx(ctx, (tx) => row<{ status: string }>(tx, sql`select status from invoice where id = ${invoiceId}`));
    if (st?.status === 'DRAFT' || st?.status === 'VOID') throw conflict('Issue the invoice before sending it');
    const sent: ReminderChannel[] = [];
    const failed: { channel: ReminderChannel; error: string }[] = [];
    for (const channel of [...new Set(channels)]) {
      const c = this.copy(t, who, this.publicLink(t.token, { v: channel === 'whatsapp' ? 'w' : 'e' }));
      const res = await this.deliver(ctx.tenantId, channel, t, c, who.locale, 'invoice');
      if (res.ok) sent.push(channel);
      else failed.push({ channel, error: res.error });
    }
    if (sent.length) await this.db.withTenantTx(ctx, (tx) => writeTimeline(tx, ctx, { name: 'invoice.sent', targetObject: 'invoice', targetId: invoiceId, properties: { channels: sent, number: t.number } }));
    return { sent, failed };
  }
}
