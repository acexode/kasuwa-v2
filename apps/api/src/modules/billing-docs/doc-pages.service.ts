import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { writeTimeline } from '../workflows/timeline';
import { CommerceSettingsService } from '../catalog/commerce-settings.service';
import { termsDays } from './payment-terms';
import { nextStep, stepKind } from './reminder-schedule';
import { AGEING_BUCKETS, bucketOf, daysOverdue, type AgeingBucket } from './ageing';

const DAY = 86_400_000;
const today = (): string => new Date().toISOString().slice(0, 10);
const dayDiff = (to: string, from: string): number => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / DAY);
const big = (v: string | null | undefined): bigint => (v && /^-?\d+$/.test(v) ? BigInt(v) : 0n);
const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
const idList = (ids: string[]) => sql`(${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`;
const personName = (n: { firstName?: string; lastName?: string } | null): string | null => (n ? [n.firstName, n.lastName].filter(Boolean).join(' ') || null : null);

export type ReminderChannel = 'whatsapp' | 'email';

type InvoiceListRow = {
  id: string; number: string | null; kind: string; status: string; currency: string; issueDate: string | null; dueDate: string | null; totalMinor: string; paidMinor: string; balanceMinor: string;
  companyId: string | null; company: string | null; contactName: { firstName?: string; lastName?: string } | null; owner: string | null; createdAt: string;
};
type QuoteListRow = {
  id: string; number: string | null; version: number; name: string; status: string; currency: string; expiryDate: string | null; totalMinor: string; company: string | null; companyId: string | null;
  contactName: { firstName?: string; lastName?: string } | null; sentAt: string | null; respondedAt: string | null; owner: string | null; updatedAt: string;
};
type Event = { name: string; at: string; actor: string | null; properties: Record<string, unknown> };

/** Read models for the invoice and quote pages: index overviews and the detail side data (activity, reminders, views). */
@Injectable()
export class DocPagesService {
  constructor(private readonly dbs: DbService, private readonly settings: CommerceSettingsService) {}

  private t<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.dbs.withTenantTx(ctx, fn);
  }

  private events(tx: Tx, object: string, id: string): Promise<Event[]> {
    return rows<{ name: string; at: string; actor: { name?: string } | null; properties: Record<string, unknown> | null }>(tx, sql`
      select name, happened_at as at, created_by as actor, properties from timeline_activity where target_object = ${object} and target_id = ${id} and deleted_at is null order by happened_at desc, created_at desc limit 200`)
      .then((r) => r.map((e) => ({ name: e.name, at: new Date(e.at).toISOString(), actor: e.actor?.name || null, properties: e.properties ?? {} })));
  }

  /* ---------- invoices ---------- */

  async invoiceOverview(ctx: RequestContext) {
    return this.t(ctx, async (tx) => {
      const now = today();
      const list = await rows<InvoiceListRow>(tx, sql`
        select i.id, i.invoice_number as number, i.kind, i.status, i.currency, i.issue_date::text as "issueDate", i.due_date::text as "dueDate",
          coalesce(i.total->>'amountMinor', '0') as "totalMinor", coalesce(i.amount_paid->>'amountMinor', '0') as "paidMinor", coalesce(i.balance_due->>'amountMinor', '0') as "balanceMinor",
          i.company_id as "companyId", c.name as company, p.name as "contactName", i.created_by->>'name' as owner, i.created_at as "createdAt"
        from invoice i left join company c on c.id = i.company_id left join person p on p.id = i.contact_id
        where i.deleted_at is null and i.kind = 'INVOICE' order by i.issue_date desc nulls first, i.created_at desc`);
      const ids = list.map((r) => r.id);
      const pays = ids.length
        ? await rows<{ invoiceId: string; method: string | null; provider: string; amountMinor: string; at: string }>(tx, sql`
            select invoice_id as "invoiceId", method, provider, coalesce(amount->>'amountMinor', '0') as "amountMinor", coalesce(paid_at, created_at) as at
            from payment where deleted_at is null and status = 'SUCCEEDED' and invoice_id in ${idList(ids)} order by coalesce(paid_at, created_at) desc`)
        : [];
      const reminders = ids.length
        ? await rows<{ id: string; at: string }>(tx, sql`select target_id as id, max(happened_at) as at from timeline_activity where target_object = 'invoice' and name = 'invoice.reminder-sent' and target_id in ${idList(ids)} group by target_id`)
        : [];
      const lastPay = new Map<string, (typeof pays)[number]>();
      for (const p of pays) if (!lastPay.has(p.invoiceId)) lastPay.set(p.invoiceId, p);
      const remindedAt = new Map(reminders.map((r) => [r.id, new Date(r.at).toISOString()]));

      // Money is never added across currencies: the tiles use the currency with the most invoices.
      const byCur = new Map<string, number>();
      for (const r of list) byCur.set(r.currency, (byCur.get(r.currency) ?? 0) + 1);
      const currency = [...byCur.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'NGN';

      const isOpen = (r: InvoiceListRow) => r.status === 'ISSUED' || r.status === 'PARTIALLY_PAID';
      const late = (r: InvoiceListRow) => isOpen(r) && !!r.dueDate && big(r.balanceMinor) > 0n && daysOverdue(r.dueDate, now) > 0;
      const shaped = list.map((r) => {
        const pay = lastPay.get(r.id);
        const open = isOpen(r) && big(r.balanceMinor) > 0n;
        return {
          id: r.id, number: r.number, status: r.status, display: r.status === 'DRAFT' ? 'DRAFT' : r.status === 'VOID' ? 'VOID' : late(r) ? 'OVERDUE' : r.status === 'PARTIALLY_PAID' ? 'PARTLY_PAID' : open ? 'UNPAID' : 'PAID',
          currency: r.currency, issueDate: r.issueDate, dueDate: r.dueDate, daysToDue: r.dueDate ? dayDiff(r.dueDate, now) : null,
          totalMinor: r.totalMinor, balanceMinor: r.balanceMinor, paidPct: big(r.totalMinor) > 0n ? Number((big(r.paidMinor) * 100n) / big(r.totalMinor)) : 0,
          customer: r.company, customerId: r.companyId, contact: personName(r.contactName), owner: r.owner,
          latest: pay ? { kind: r.status === 'PARTIALLY_PAID' ? 'part' : 'paid', method: pay.method ?? pay.provider, at: new Date(pay.at).toISOString() }
            : remindedAt.has(r.id) ? { kind: 'reminded', at: remindedAt.get(r.id)! }
              : r.status === 'DRAFT' ? { kind: 'notSent', at: null } : { kind: 'sent', at: r.issueDate },
        };
      });

      const inCur = list.filter((r) => r.currency === currency);
      const sent = inCur.filter((r) => r.status !== 'DRAFT' && r.status !== 'VOID');
      const openRows = inCur.filter((r) => isOpen(r) && big(r.balanceMinor) > 0n);
      const overdue = openRows.filter(late);
      const drafts = inCur.filter((r) => r.status === 'DRAFT');
      const sum = (xs: InvoiceListRow[], k: 'totalMinor' | 'balanceMinor') => xs.reduce((s, r) => s + big(r[k]), 0n);
      const topLate = overdue.length ? [...overdue].sort((a, b) => Number(big(b.balanceMinor) - big(a.balanceMinor)))[0]!.company : null;

      const monthStart = `${now.slice(0, 7)}-01`;
      const monthPays = await rows<{ amountMinor: string; at: string; issue: string | null }>(tx, sql`
        select coalesce(p.amount->>'amountMinor', '0') as "amountMinor", coalesce(p.paid_at, p.created_at) as at, i.issue_date::text as issue
        from payment p left join invoice i on i.id = p.invoice_id
        where p.deleted_at is null and p.status = 'SUCCEEDED' and coalesce(p.amount->>'currencyCode', 'NGN') = ${currency} and coalesce(p.paid_at, p.created_at) >= ${monthStart}::date`);
      const days = monthPays.filter((p) => p.issue).map((p) => Math.max(0, dayDiff(new Date(p.at).toISOString(), p.issue!)));

      const ageing = Object.fromEntries(AGEING_BUCKETS.map((b) => [b, 0n])) as Record<AgeingBucket, bigint>;
      for (const r of openRows) ageing[bucketOf(r.dueDate, now)] += big(r.balanceMinor);

      const sentAll = shaped.filter((r) => r.display !== 'DRAFT' && r.display !== 'VOID');
      return {
        currency,
        tabs: { all: list.length, drafts: shaped.filter((r) => r.display === 'DRAFT').length, unpaid: shaped.filter((r) => ['UNPAID', 'PARTLY_PAID', 'OVERDUE'].includes(r.display)).length, overdue: shaped.filter((r) => r.display === 'OVERDUE').length, paid: shaped.filter((r) => r.display === 'PAID').length },
        stats: {
          outstanding: { amountMinor: sum(openRows, 'balanceMinor').toString(), count: openRows.length },
          overdue: { amountMinor: sum(overdue, 'balanceMinor').toString(), count: overdue.length, topCustomer: topLate },
          collected: { amountMinor: monthPays.reduce((s, p) => s + big(p.amountMinor), 0n).toString(), count: monthPays.length, avgDays: days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : null },
          drafts: { amountMinor: sum(drafts, 'totalMinor').toString(), count: drafts.length },
        },
        ageing: Object.fromEntries(AGEING_BUCKETS.map((b) => [b, ageing[b].toString()])),
        footer: { sentCount: sentAll.length, totalMinor: sum(sent, 'totalMinor').toString(), balanceMinor: sum(sent, 'balanceMinor').toString() },
        rows: shaped,
      };
    });
  }

  async invoiceDetail(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const inv = await row<{
        id: string; number: string | null; status: string; issueDate: string | null; dueDate: string | null; createdAt: string; createdBy: { name?: string } | null; companyId: string | null; contactId: string | null;
        quoteId: string | null; orderId: string | null; companyName: string | null; poNumber: string | null; paymentTerms: string | null; paymentTermsDays: number | null; remindersEnabled: boolean; balanceMinor: string; publicToken: string | null;
      }>(tx, sql`select i.id, i.invoice_number as number, i.status, i.issue_date::text as "issueDate", i.due_date::text as "dueDate", i.created_at as "createdAt", i.created_by as "createdBy",
          i.company_id as "companyId", i.contact_id as "contactId", i.quote_id as "quoteId", i.sales_order_id as "orderId", c.name as "companyName", i.po_number as "poNumber", i.payment_terms as "paymentTerms", i.payment_terms_days as "paymentTermsDays", i.reminders_enabled as "remindersEnabled", i.public_token as "publicToken",
          coalesce(i.balance_due->>'amountMinor', '0') as "balanceMinor"
        from invoice i left join company c on c.id = i.company_id where i.id = ${id} and i.deleted_at is null`);
      if (!inv) throw notFound('Invoice not found');
      const contact = inv.contactId
        ? await row<{ name: { firstName?: string; lastName?: string } | null; email: string | null }>(tx, sql`select name, emails->>'primaryEmail' as email from person where id = ${inv.contactId}`)
        : undefined;
      const quote = inv.quoteId
        ? await row<{ id: string; number: string | null; version: number; opportunityId: string | null; deal: string | null }>(tx, sql`
            select q.id, q.quote_number as number, q.version, q.opportunity_id as "opportunityId", o.name as deal from quote q left join opportunity o on o.id = q.opportunity_id where q.id = ${inv.quoteId}`)
        : undefined;
      const providers = await rows<{ provider: string }>(tx, sql`select provider from payment_provider_config where is_active and provider <> 'log' and secret_enc is not null order by provider`);
      const evs = await this.events(tx, 'invoice', id);
      const pays = await rows<{ id: string; amountMinor: string; method: string | null; provider: string; at: string }>(tx, sql`
        select id, coalesce(amount->>'amountMinor', '0') as "amountMinor", method, provider, coalesce(paid_at, created_at) as at from payment
        where invoice_id = ${id} and status = 'SUCCEEDED' and deleted_at is null order by coalesce(paid_at, created_at) desc`);
      const auto = await rows<{ id: string; stepId: string; offsetDays: number; channel: ReminderChannel; status: string; scheduledFor: string; sentAt: string | null; openedAt: string | null; error: string | null; msgStatus: string | null }>(tx, sql`
        select r.id, r.step_id as "stepId", r.offset_days as "offsetDays", r.channel, r.status, r.scheduled_for as "scheduledFor", r.sent_at as "sentAt", r.opened_at as "openedAt", r.error, m.status as "msgStatus"
        from invoice_reminder r left join chat_message m on m.id = r.message_id where r.invoice_id = ${id} order by coalesce(r.sent_at, r.scheduled_for) desc`);
      const set = await this.settings.get(tx);
      const tz = (await row<{ tz: string }>(tx, sql`select default_time_zone as tz from tenant where id = ${ctx.tenantId}`))?.tz ?? 'UTC';
      const open = inv.status === 'ISSUED' || inv.status === 'PARTIALLY_PAID';
      const next = open && inv.remindersEnabled && set.invoiceReminders.enabled && inv.dueDate && big(inv.balanceMinor) > 0n
        ? nextStep({ schedule: set.invoiceReminders, dueDate: inv.dueDate, issueDate: inv.issueDate, sentStepIds: new Set(auto.map((a) => a.stepId)), timeZone: tz }, new Date())
        : null;
      const viewEvents = evs.filter((e) => e.name === 'invoice.viewed');
      const sentEvents = evs.filter((e) => e.name === 'invoice.sent');
      const sentVia = [...new Set(sentEvents.flatMap((e) => (Array.isArray(e.properties.channels) ? (e.properties.channels as string[]) : [])))];
      const state = (a: (typeof auto)[number]): 'read' | 'opened' | 'delivered' | 'sent' | 'failed' =>
        a.status === 'failed' ? 'failed' : a.openedAt ? (a.channel === 'whatsapp' ? 'read' : 'opened') : a.msgStatus === 'READ' ? 'read' : a.msgStatus === 'DELIVERED' ? 'delivered' : 'sent';
      const manual = evs.filter((e) => e.name === 'invoice.reminder-sent' && !e.properties.auto).map((e) => ({ at: e.at, by: e.actor, channel: String(e.properties.channel ?? 'email'), auto: false as const }));
      const automatic = auto.filter((a) => a.status === 'sent' || a.status === 'failed').map((a) => ({ at: new Date(a.sentAt ?? a.scheduledFor).toISOString(), by: null, channel: a.channel, auto: true as const, ...stepKind(a.offsetDays), state: state(a), error: a.error }));
      return {
        publicPath: inv.publicToken ? `/i/${inv.publicToken}` : null,
        poNumber: inv.poNumber,
        paymentTerms: inv.paymentTerms ? { code: inv.paymentTerms, days: termsDays(inv.paymentTerms, inv.paymentTermsDays) } : null,
        views: { count: viewEvents.length, first: viewEvents.at(-1)?.at ?? null, last: viewEvents[0]?.at ?? null, lastVia: (viewEvents[0]?.properties.via as string | null | undefined) ?? null },
        sentVia,
        autoReminders: { enabled: inv.remindersEnabled, workspaceEnabled: set.invoiceReminders.enabled, next: next ? { stepId: next.step.id, channel: next.step.channel, at: next.at.toISOString(), ...stepKind(next.step.offsetDays) } : null },
        company: inv.companyId ? { id: inv.companyId, name: inv.companyName } : null,
        contact: inv.contactId ? { id: inv.contactId, name: personName(contact?.name ?? null), email: contact?.email ?? null } : null,
        quote: quote ? { id: quote.id, number: quote.number, version: quote.version } : null,
        deal: quote?.opportunityId ? { id: quote.opportunityId, name: quote.deal } : null,
        owner: inv.createdBy?.name || null,
        createdAt: new Date(inv.createdAt).toISOString(),
        netDays: inv.issueDate && inv.dueDate ? dayDiff(inv.dueDate, inv.issueDate) : null,
        payBy: providers.map((p) => p.provider),
        reminders: [...manual, ...automatic].sort((a, b) => b.at.localeCompare(a.at)),
        issuedAt: evs.filter((e) => e.name === 'invoice.issued').map((e) => e.at).pop() ?? null,
        issuedBy: evs.filter((e) => e.name === 'invoice.issued').map((e) => e.actor).pop() ?? null,
        payments: pays.map((p) => ({ id: p.id, amountMinor: p.amountMinor, method: p.method ?? p.provider, at: new Date(p.at).toISOString() })),
        events: evs,
      };
    });
  }

  async logReminder(ctx: RequestContext, id: string, channel: ReminderChannel) {
    return this.t(ctx, async (tx) => {
      const inv = await row<{ id: string; number: string | null; status: string }>(tx, sql`select id, invoice_number as number, status from invoice where id = ${id} and deleted_at is null`);
      if (!inv) throw notFound('Invoice not found');
      await writeTimeline(tx, ctx, { name: 'invoice.reminder-sent', targetObject: 'invoice', targetId: id, properties: { channel, number: inv.number } });
      return { id, channel, at: new Date().toISOString() };
    });
  }

  async setAutoReminders(ctx: RequestContext, id: string, enabled: boolean) {
    return this.t(ctx, async (tx) => {
      const inv = await row<{ number: string | null }>(tx, sql`update invoice set reminders_enabled = ${enabled}, updated_at = now() where id = ${id} and deleted_at is null returning invoice_number as number`);
      if (!inv) throw notFound('Invoice not found');
      await writeTimeline(tx, ctx, { name: 'invoice.auto-reminders', targetObject: 'invoice', targetId: id, properties: { enabled, number: inv.number } });
      return { id, enabled };
    });
  }

  /* ---------- quotes ---------- */

  async quoteOverview(ctx: RequestContext) {
    return this.t(ctx, async (tx) => {
      const now = today();
      const list = await rows<QuoteListRow>(tx, sql`
        select q.id, q.quote_number as number, q.version, q.name, q.status, q.currency, q.expiry_date::text as "expiryDate", coalesce(q.total->>'amountMinor', '0') as "totalMinor",
          c.name as company, q.company_id as "companyId", p.name as "contactName", q.sent_at as "sentAt", q.responded_at as "respondedAt", q.created_by->>'name' as owner, q.updated_at as "updatedAt"
        from quote q left join company c on c.id = q.company_id left join person p on p.id = q.contact_id
        where q.deleted_at is null order by q.created_at desc, q.quote_number desc nulls last`);
      const ids = list.map((q) => q.id);
      const views = ids.length
        ? await rows<{ id: string; n: string; last: string }>(tx, sql`select target_id as id, count(*)::text as n, max(happened_at) as last from timeline_activity where target_object = 'quote' and name = 'quote.viewed' and target_id in ${idList(ids)} group by target_id`)
        : [];
      const invoices = ids.length
        ? await rows<{ quoteId: string; id: string; number: string | null; status: string }>(tx, sql`select quote_id as "quoteId", id, invoice_number as number, status from invoice where quote_id in ${idList(ids)} and deleted_at is null order by created_at`)
        : [];
      const orders = ids.length
        ? await rows<{ quoteId: string; id: string }>(tx, sql`select quote_id as "quoteId", id from sales_order where quote_id in ${idList(ids)} and deleted_at is null`)
        : [];
      const viewBy = new Map(views.map((v) => [v.id, { n: Number(v.n), last: new Date(v.last).toISOString() }]));
      const invBy = new Map(invoices.map((i) => [i.quoteId, i]));
      const orderBy = new Set(orders.map((o) => o.quoteId));

      const byCur = new Map<string, number>();
      for (const q of list) byCur.set(q.currency, (byCur.get(q.currency) ?? 0) + 1);
      const currency = [...byCur.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'NGN';

      const shaped = list.map((q) => {
        const v = viewBy.get(q.id);
        const expired = q.status === 'SENT' && !!q.expiryDate && q.expiryDate < now;
        const status = expired ? 'EXPIRED' : q.status === 'SENT' && v ? 'VIEWED' : q.status;
        const inv = invBy.get(q.id);
        return {
          id: q.id, number: q.number, version: q.version, name: q.name, status, rawStatus: q.status, currency: q.currency, totalMinor: q.totalMinor,
          customer: q.company, customerId: q.companyId, contact: personName(q.contactName), owner: q.owner,
          expiryDate: q.expiryDate, daysLeft: q.expiryDate ? dayDiff(q.expiryDate, now) : null, sentAt: iso(q.sentAt), respondedAt: iso(q.respondedAt), views: v ?? null,
          invoice: inv ? { id: inv.id, number: inv.number } : null, hasOrder: orderBy.has(q.id),
        };
      });
      const inCur = shaped.filter((q) => q.currency === currency);
      const sum = (xs: typeof shaped) => xs.reduce((s, q) => s + big(q.totalMinor), 0n).toString();
      const drafts = inCur.filter((q) => q.rawStatus === 'DRAFT' || q.rawStatus === 'IN_REVIEW');
      const ready = inCur.filter((q) => q.rawStatus === 'APPROVED');
      const sent = inCur.filter((q) => q.rawStatus === 'SENT' && q.status !== 'EXPIRED');
      const accepted = inCur.filter((q) => q.rawStatus === 'ACCEPTED');
      return {
        currency,
        tabs: {
          all: shaped.length, drafts: shaped.filter((q) => q.rawStatus === 'DRAFT').length, needsApproval: shaped.filter((q) => q.rawStatus === 'IN_REVIEW').length, ready: shaped.filter((q) => q.rawStatus === 'APPROVED').length,
          withCustomers: shaped.filter((q) => q.rawStatus === 'SENT' && q.status !== 'EXPIRED').length, accepted: shaped.filter((q) => q.rawStatus === 'ACCEPTED').length, closed: shaped.filter((q) => q.rawStatus === 'REJECTED' || q.status === 'EXPIRED' || q.rawStatus === 'EXPIRED').length,
        },
        stats: {
          drafts: { amountMinor: sum(drafts), count: drafts.length },
          ready: { amountMinor: sum(ready), count: ready.length, approvedByManager: ready.filter((q) => q.rawStatus === 'APPROVED').length },
          withCustomers: { amountMinor: sum(sent), count: sent.length, opened: sent.filter((q) => q.views).length },
          accepted: { amountMinor: sum(accepted), count: accepted.length, notInvoiced: accepted.filter((q) => !q.invoice).length },
        },
        footer: { count: shaped.length, totalMinor: sum(inCur) },
        rows: shaped,
      };
    });
  }

  async quoteDetail(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const q = await row<{
        id: string; companyId: string | null; contactId: string | null; opportunityId: string | null; priceBookId: string | null; createdBy: { name?: string } | null; responseNote: string | null;
        respondedAt: string | null; sentAt: string | null; approvalRequestId: string | null; maxDiscount: string | null; companyName: string | null; deal: string | null; book: string | null; status: string;
        poNumber: string | null; paymentTerms: string | null; paymentTermsDays: number | null;
      }>(tx, sql`select q.id, q.company_id as "companyId", q.contact_id as "contactId", q.opportunity_id as "opportunityId", q.price_book_id as "priceBookId", q.created_by as "createdBy",
          q.response_note as "responseNote", q.responded_at as "respondedAt", q.sent_at as "sentAt", q.approval_request_id as "approvalRequestId", q.max_discount_pct::text as "maxDiscount",
          c.name as "companyName", o.name as deal, b.name as book, q.status, q.po_number as "poNumber", q.payment_terms as "paymentTerms", q.payment_terms_days as "paymentTermsDays"
        from quote q left join company c on c.id = q.company_id left join opportunity o on o.id = q.opportunity_id left join price_book b on b.id = q.price_book_id
        where q.id = ${id} and q.deleted_at is null`);
      if (!q) throw notFound('Quote not found');
      const contact = q.contactId
        ? await row<{ name: { firstName?: string; lastName?: string } | null; email: string | null; title: string | null }>(tx, sql`select name, emails->>'primaryEmail' as email, job_title as title from person where id = ${q.contactId}`)
        : undefined;
      const order = await row<{ id: string; number: string | null }>(tx, sql`select id, order_number as number from sales_order where quote_id = ${id} and deleted_at is null order by created_at limit 1`);
      const invoice = await row<{ id: string; number: string | null; status: string; totalMinor: string }>(tx, sql`select id, invoice_number as number, status, coalesce(total->>'amountMinor', '0') as "totalMinor" from invoice where quote_id = ${id} and deleted_at is null order by created_at limit 1`);
      const evs = await this.events(tx, 'quote', id);
      const viewEvents = evs.filter((e) => e.name === 'quote.viewed');
      return {
        company: q.companyId ? { id: q.companyId, name: q.companyName } : null,
        contact: q.contactId ? { id: q.contactId, name: personName(contact?.name ?? null), email: contact?.email ?? null, title: contact?.title ?? null } : null,
        deal: q.opportunityId ? { id: q.opportunityId, name: q.deal } : null,
        poNumber: q.poNumber, paymentTerms: q.paymentTerms ? { code: q.paymentTerms, days: termsDays(q.paymentTerms, q.paymentTermsDays) } : null,
        priceBook: q.book, preparedBy: q.createdBy?.name || null,
        approvedByManager: !!q.approvalRequestId, maxDiscountPct: q.maxDiscount ? Number(q.maxDiscount) : 0,
        sent: q.sentAt ? { at: new Date(q.sentAt).toISOString(), by: evs.filter((e) => e.name === 'quote.sent').map((e) => e.actor).pop() ?? null } : null,
        approvedAt: evs.filter((e) => e.name === 'quote.approved').map((e) => e.at).pop() ?? null,
        views: { count: viewEvents.length, first: viewEvents.at(-1)?.at ?? null, last: viewEvents[0]?.at ?? null },
        response: q.respondedAt ? { at: new Date(q.respondedAt).toISOString(), note: q.responseNote } : null,
        order: order ? { id: order.id, number: order.number } : null,
        invoice: invoice ? { id: invoice.id, number: invoice.number, status: invoice.status, totalMinor: invoice.totalMinor } : null,
        events: evs,
      };
    });
  }
}
