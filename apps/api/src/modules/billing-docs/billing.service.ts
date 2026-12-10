import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { uuidv7 } from '@kasuwa/shared';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { conflict, notFound, unprocessable } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { CommerceSettingsService } from '../catalog/commerce-settings.service';
import { minorOf, money } from '../catalog/money';
import { PricingService, type PricedLineInput } from '../catalog/pricing.service';
import { DOCUMENT_PORT, type DocumentPort } from '../quotes/document-port';
import { buildCommercePdf } from '../quotes/render';
import { writeTimeline } from '../workflows/timeline';
import { addDays, buildAgeing } from './ageing';
import { CommerceDocsService } from './commerce-docs.service';
import { EINVOICE_PROVIDERS, type EInvoiceProvider } from './einvoice';
import { termsDays, termsFromDays, termsLabel } from './payment-terms';
import { nextBillDate, type Interval } from './recurrence';

const today = (): string => new Date().toISOString().slice(0, 10);

type InvoiceRow = {
  id: string; invoice_number: string | null; kind: string; status: string; company_id: string | null; contact_id: string | null; currency: string; tax_inclusive: boolean; apply_wht: boolean;
  issue_date: string | null; due_date: string | null; credited_invoice_id: string | null; programme_id: string | null; irn: string | null; e_invoice_status: string;
  total: { amountMinor?: string } | null; tax_total: { amountMinor?: string } | null; balance_due: { amountMinor?: string } | null; amount_paid: { amountMinor?: string } | null; wht_total: { amountMinor?: string } | null;
  subtotal: { amountMinor?: string } | null; discount_total: { amountMinor?: string } | null; notes: string | null;
  po_number: string | null; payment_terms: string | null; payment_terms_days: number | null;
};

export type PaymentApplication = {
  invoiceId: string;
  amountMinor: bigint;
  currency: string;
  provider: string;
  reference: string;
  method?: string | null;
  paidAt?: Date;
  payerEmail?: string | null;
  raw?: Record<string, unknown>;
  paymentLinkId?: string | null;
  /** Provider fee in minor units and where it came from; null when unknown (manual payments). */
  feeMinor?: bigint | null;
  feeSource?: 'PROVIDER' | 'CALCULATED' | null;
};

@Injectable()
export class BillingService {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly outbox: OutboxService,
    private readonly docs: CommerceDocsService,
    private readonly pricing: PricingService,
    private readonly settings: CommerceSettingsService,
    @Inject(DOCUMENT_PORT) private readonly documents: DocumentPort,
    @Inject(EINVOICE_PROVIDERS) private readonly einvoiceProviders: EInvoiceProvider[],
  ) {}

  private t<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.dbs.withTenantTx(ctx, fn);
  }

  /* ---------- orders ---------- */

  async orderFromQuote(ctx: RequestContext, quoteId: string) {
    return this.t(ctx, async (tx) => {
      const q = await row<Record<string, unknown>>(tx, sql`select * from quote where id = ${quoteId} and deleted_at is null for update`);
      if (!q) throw notFound('Quote not found');
      if (q.status !== 'ACCEPTED') throw conflict('Only an accepted quote can become an order');
      if (await row(tx, sql`select 1 from sales_order where quote_id = ${quoteId} and status <> 'CANCELLED' and deleted_at is null`)) throw conflict('An order already exists for this quote');
      const order = await this.records.create(tx, ctx, 'salesOrder', {
        quoteId, opportunityId: q.opportunity_id, companyId: q.company_id, contactId: q.contact_id, currency: q.currency, taxInclusive: q.tax_inclusive, applyWht: q.apply_wht,
        orderDate: today(), notes: q.terms ?? null,
      });
      await this.docs.copyLines(tx, ctx, 'quote', quoteId, 'salesOrder', order.id);
      await writeTimeline(tx, ctx, { name: 'order.created', targetObject: 'quote', targetId: quoteId, properties: { orderId: order.id } });
      if (q.opportunity_id) await writeTimeline(tx, ctx, { name: 'order.created', targetObject: 'opportunity', targetId: String(q.opportunity_id), properties: { orderId: order.id } });
      return this.records.get(tx, ctx, 'salesOrder', order.id);
    });
  }

  private async moveStatus(ctx: RequestContext, table: string, object: string, id: string, from: string[], to: string, label: string) {
    return this.t(ctx, async (tx) => {
      const r = await row<{ id: string }>(tx, sql`update ${sql.identifier(table)} set status = ${to}, updated_at = now() where id = ${id} and status in (${sql.join(from.map((f) => sql`${f}`), sql`, `)}) and deleted_at is null returning id`);
      if (!r) {
        const exists = await row(tx, sql`select 1 from ${sql.identifier(table)} where id = ${id} and deleted_at is null`);
        if (!exists) throw notFound(`${label} not found`);
        throw conflict(`This ${label.toLowerCase()} cannot move to ${to} from its current status`);
      }
      await writeTimeline(tx, ctx, { name: `${object}.${to.toLowerCase()}`, targetObject: object, targetId: id, properties: { to } });
      await this.outbox.emit(tx, ctx, { type: `${object}.${to.toLowerCase()}`, object, recordId: id, payload: { to } });
      return this.records.get(tx, ctx, object, id);
    });
  }

  confirmOrder(ctx: RequestContext, id: string) { return this.moveStatus(ctx, 'sales_order', 'salesOrder', id, ['DRAFT'], 'CONFIRMED', 'Order'); }
  fulfilOrder(ctx: RequestContext, id: string) { return this.moveStatus(ctx, 'sales_order', 'salesOrder', id, ['CONFIRMED'], 'FULFILLED', 'Order'); }
  cancelOrder(ctx: RequestContext, id: string) { return this.moveStatus(ctx, 'sales_order', 'salesOrder', id, ['DRAFT', 'CONFIRMED'], 'CANCELLED', 'Order'); }
  setPurchaseOrderStatus(ctx: RequestContext, id: string, to: 'SENT' | 'RECEIVED' | 'CANCELLED') {
    const from = { SENT: ['DRAFT'], RECEIVED: ['SENT'], CANCELLED: ['DRAFT', 'SENT'] }[to];
    return this.moveStatus(ctx, 'purchase_order', 'purchaseOrder', id, from, to, 'Purchase order');
  }

  async invoiceFromOrder(ctx: RequestContext, orderId: string) {
    return this.t(ctx, async (tx) => {
      const o = await row<Record<string, unknown>>(tx, sql`select * from sales_order where id = ${orderId} and deleted_at is null for update`);
      if (!o) throw notFound('Order not found');
      if (o.status !== 'CONFIRMED' && o.status !== 'FULFILLED') throw conflict('Confirm the order before invoicing it');
      if (await row(tx, sql`select 1 from invoice where sales_order_id = ${orderId} and kind = 'INVOICE' and status <> 'VOID' and deleted_at is null`)) throw conflict('This order has already been invoiced');
      const inv = await this.records.create(tx, ctx, 'invoice', {
        salesOrderId: orderId, quoteId: o.quote_id, companyId: o.company_id, contactId: o.contact_id, currency: o.currency, taxInclusive: o.tax_inclusive, applyWht: o.apply_wht,
        ...(await this.termsOfQuote(tx, o.quote_id as string | null)),
      });
      await this.docs.copyLines(tx, ctx, 'salesOrder', orderId, 'invoice', inv.id);
      await writeTimeline(tx, ctx, { name: 'invoice.created', targetObject: 'salesOrder', targetId: orderId, properties: { invoiceId: inv.id } });
      return this.records.get(tx, ctx, 'invoice', inv.id);
    });
  }

  /* ---------- invoices ---------- */

  async createInvoice(ctx: RequestContext, input: { companyId?: string | null; contactId?: string | null; currency?: string; taxInclusive?: boolean; applyWht?: boolean; lines: PricedLineInput[]; notes?: string; dueDate?: string; poNumber?: string; paymentTerms?: string; paymentTermsDays?: number }) {
    return this.t(ctx, async (tx) => {
      const s = await this.settings.get(tx);
      const currency = input.currency ?? s.defaultCurrency;
      const taxInclusive = input.taxInclusive ?? s.taxInclusive;
      const applyWht = input.applyWht ?? false;
      const inv = await this.records.create(tx, ctx, 'invoice', { companyId: input.companyId ?? null, contactId: input.contactId ?? null, currency, taxInclusive, applyWht, notes: input.notes ?? null, dueDate: input.dueDate ?? null,
        poNumber: input.poNumber?.trim() || null, paymentTerms: input.paymentTerms ?? null, paymentTermsDays: input.paymentTerms === 'CUSTOM' ? (input.paymentTermsDays ?? null) : null });
      const priced = await this.pricing.priceDocument(tx, { currency, taxInclusive, applyWht, lines: await this.pricing.expand(tx, input.lines) });
      await this.docs.replaceLines(tx, ctx, 'invoice', inv.id, priced);
      return this.records.get(tx, ctx, 'invoice', inv.id);
    });
  }

  /** PO number and terms the customer agreed on the quote carry onto the invoice. */
  private async termsOfQuote(tx: Tx, quoteId: string | null): Promise<Record<string, unknown>> {
    if (!quoteId) return {};
    const q = await row<{ po_number: string | null; payment_terms: string | null; payment_terms_days: number | null }>(tx, sql`select po_number, payment_terms, payment_terms_days from quote where id = ${quoteId}`);
    return q ? { poNumber: q.po_number, paymentTerms: q.payment_terms, paymentTermsDays: q.payment_terms_days } : {};
  }

  private async invoice(tx: Tx, id: string, lock = false): Promise<InvoiceRow> {
    const i = await row<InvoiceRow>(tx, lock ? sql`select * from invoice where id = ${id} and deleted_at is null for update` : sql`select * from invoice where id = ${id} and deleted_at is null`);
    if (!i) throw notFound('Invoice not found');
    return i;
  }

  async issue(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const inv = await this.invoice(tx, id, true);
      if (inv.status !== 'DRAFT') throw conflict('Only draft invoices can be issued');
      const n = await row<{ n: string }>(tx, sql`select count(*)::text as n from invoice_line where invoice_id = ${id} and deleted_at is null`);
      if (!Number(n!.n)) throw unprocessable('An invoice needs at least one line');
      const total = minorOf(inv.total);
      if (inv.kind === 'CREDIT_NOTE') {
        const orig = await this.invoice(tx, inv.credited_invoice_id ?? '', true);
        const used = await row<{ s: string }>(tx, sql`select coalesce(sum((total->>'amountMinor')::bigint), 0)::text as s from invoice where credited_invoice_id = ${orig.id} and kind = 'CREDIT_NOTE' and status = 'ISSUED' and deleted_at is null`);
        if (BigInt(used!.s) + total > minorOf(orig.total)) throw unprocessable('Credit notes cannot exceed the original invoice total');
      }
      const s = await this.settings.get(tx);
      const number = await this.settings.nextNumber(tx, ctx.tenantId, inv.kind === 'CREDIT_NOTE' ? 'creditNote' : 'invoice');
      const issueDate = today();
      const days = termsDays(inv.payment_terms, inv.payment_terms_days) ?? s.paymentTermsDays;
      const due = inv.due_date ?? addDays(issueDate, days);
      const token = randomBytes(24).toString('base64url');
      await tx.execute(sql`update invoice set status = 'ISSUED', invoice_number = ${number}, issue_date = ${issueDate}::date, due_date = ${due}::date, public_token = ${token}, updated_at = now() where id = ${id}`);
      await this.docs.recomputeBalance(tx, id);
      if (inv.credited_invoice_id) await this.docs.recomputeBalance(tx, inv.credited_invoice_id);
      await writeTimeline(tx, ctx, { name: 'invoice.issued', targetObject: 'invoice', targetId: id, properties: { number, total: inv.total } });
      if (inv.company_id) await writeTimeline(tx, ctx, { name: 'invoice.issued', targetObject: 'company', targetId: inv.company_id, properties: { invoiceId: id, number } });
      await this.outbox.emit(tx, ctx, { type: 'invoice.issued', object: 'invoice', recordId: id, payload: { number, total: inv.total, kind: inv.kind, companyId: inv.company_id } });
      return this.records.get(tx, ctx, 'invoice', id);
    });
  }

  async voidInvoice(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const inv = await this.invoice(tx, id, true);
      if (inv.status === 'VOID') return this.records.get(tx, ctx, 'invoice', id);
      if (inv.status === 'DRAFT') throw conflict('Delete a draft instead of voiding it');
      if (minorOf(inv.amount_paid) > 0n) throw conflict('An invoice with payments cannot be voided. Issue a credit note instead.');
      const credits = await row(tx, sql`select 1 from invoice where credited_invoice_id = ${id} and status = 'ISSUED' and deleted_at is null`);
      if (credits) throw conflict('An invoice with credit notes cannot be voided');
      await tx.execute(sql`update invoice set status = 'VOID', balance_due = ${JSON.stringify(money(0n, inv.currency))}::jsonb, updated_at = now() where id = ${id}`);
      if (inv.credited_invoice_id) await this.docs.recomputeBalance(tx, inv.credited_invoice_id);
      await writeTimeline(tx, ctx, { name: 'invoice.void', targetObject: 'invoice', targetId: id, properties: { number: inv.invoice_number } });
      await this.outbox.emit(tx, ctx, { type: 'invoice.void', object: 'invoice', recordId: id, payload: { number: inv.invoice_number } });
      return this.records.get(tx, ctx, 'invoice', id);
    });
  }

  /** Credit note for the whole invoice (no `lines`) or for the given manual lines. Lands as a draft; issuing it applies the credit. */
  async creditNote(ctx: RequestContext, invoiceId: string, lines?: PricedLineInput[]) {
    return this.t(ctx, async (tx) => {
      const inv = await this.invoice(tx, invoiceId, true);
      if (inv.kind !== 'INVOICE' || !['ISSUED', 'PARTIALLY_PAID', 'PAID'].includes(inv.status)) throw conflict('Credit notes apply to issued invoices');
      const cn = await this.records.create(tx, ctx, 'invoice', { kind: 'CREDIT_NOTE', companyId: inv.company_id, contactId: inv.contact_id, currency: inv.currency, taxInclusive: inv.tax_inclusive, applyWht: inv.apply_wht, notes: `Credit note for ${inv.invoice_number}` });
      await tx.execute(sql`update invoice set credited_invoice_id = ${invoiceId} where id = ${cn.id}`);
      if (lines?.length) {
        const priced = await this.pricing.priceDocument(tx, { currency: inv.currency, taxInclusive: inv.tax_inclusive, applyWht: inv.apply_wht, lines });
        await this.docs.replaceLines(tx, ctx, 'invoice', cn.id, priced);
      } else {
        await this.docs.copyLines(tx, ctx, 'invoice', invoiceId, 'invoice', cn.id);
      }
      await writeTimeline(tx, ctx, { name: 'invoice.credit-note-created', targetObject: 'invoice', targetId: invoiceId, properties: { creditNoteId: cn.id } });
      return this.records.get(tx, ctx, 'invoice', cn.id);
    });
  }

  /** Records a payment against an invoice. Idempotent on (provider, reference): a replay returns the first result. */
  async applyPayment(tx: Tx, ctx: Pick<RequestContext, 'tenantId' | 'actor' | 'userName'>, p: PaymentApplication): Promise<{ paymentId: string; duplicate: boolean; invoiceStatus: string }> {
    const inv = await this.invoice(tx, p.invoiceId, true);
    if (inv.kind !== 'INVOICE') throw unprocessable('Payments cannot be applied to a credit note');
    if (inv.currency !== p.currency) throw unprocessable(`Payment currency ${p.currency} does not match the invoice currency ${inv.currency}`);
    if (p.amountMinor <= 0n) throw unprocessable('Payment amount must be positive');
    const id = uuidv7();
    const actor = JSON.stringify({ source: ctx.actor.type === 'user' ? 'MANUAL' : 'SYSTEM', id: ctx.actor.id, name: ctx.userName ?? '' });
    const ins = await row<{ id: string }>(tx, sql`insert into payment (id, tenant_id, programme_id, created_by, updated_by, invoice_id, amount, provider, reference, status, method, paid_at, payer_email, raw, payment_link_id, fee_minor, fee_source)
      values (${id}, ${ctx.tenantId}, ${inv.programme_id}, ${actor}::jsonb, ${actor}::jsonb, ${p.invoiceId}, ${JSON.stringify(money(p.amountMinor, p.currency))}::jsonb, ${p.provider}, ${p.reference}, 'SUCCEEDED',
        ${p.method ?? null}, ${(p.paidAt ?? new Date()).toISOString()}::timestamptz, ${p.payerEmail ?? null}, ${JSON.stringify(p.raw ?? {})}::jsonb, ${p.paymentLinkId ?? null}, ${p.feeMinor === undefined || p.feeMinor === null ? null : p.feeMinor.toString()}::bigint, ${p.feeSource ?? null})
      on conflict (tenant_id, provider, reference) where reference is not null do nothing returning id`);
    if (!ins) {
      const prev = await row<{ id: string }>(tx, sql`select id from payment where provider = ${p.provider} and reference = ${p.reference}`);
      return { paymentId: prev!.id, duplicate: true, invoiceStatus: inv.status };
    }
    await this.docs.recomputeBalance(tx, p.invoiceId);
    const after = await this.invoice(tx, p.invoiceId);
    await writeTimeline(tx, ctx, { name: 'payment.received', targetObject: 'invoice', targetId: p.invoiceId, properties: { paymentId: id, amountMinor: p.amountMinor.toString(), currency: p.currency, provider: p.provider, reference: p.reference } });
    if (inv.company_id) await writeTimeline(tx, ctx, { name: 'payment.received', targetObject: 'company', targetId: inv.company_id, properties: { invoiceId: p.invoiceId, amountMinor: p.amountMinor.toString(), currency: p.currency } });
    await this.outbox.emitFor(tx, ctx.tenantId, ctx.actor, { type: 'payment.received', object: 'payment', recordId: id, payload: { invoiceId: p.invoiceId, amountMinor: p.amountMinor.toString(), currency: p.currency, provider: p.provider, reference: p.reference, invoiceStatus: after.status, companyId: inv.company_id } });
    if (after.status === 'PAID' && inv.status !== 'PAID') await this.outbox.emitFor(tx, ctx.tenantId, ctx.actor, { type: 'invoice.paid', object: 'invoice', recordId: p.invoiceId, payload: { number: inv.invoice_number } });
    return { paymentId: id, duplicate: false, invoiceStatus: after.status };
  }

  /** Settles an already recorded, unmatched payment against an invoice (reconciliation). Overpayment is refused; part payment is fine. */
  async attachPayment(tx: Tx, ctx: Pick<RequestContext, 'tenantId' | 'actor' | 'userName'>, paymentId: string, invoiceId: string): Promise<{ invoiceStatus: string; companyId: string | null; number: string | null }> {
    const inv = await this.invoice(tx, invoiceId, true);
    if (inv.kind !== 'INVOICE') throw unprocessable('Payments cannot be applied to a credit note');
    if (!['ISSUED', 'PARTIALLY_PAID'].includes(inv.status)) throw conflict('Payments can only be matched to issued, unpaid invoices');
    const pay = await row<{ id: string; invoice_id: string | null; status: string; amount: { amountMinor?: string; currencyCode?: string } | null; provider: string; reference: string | null }>(tx, sql`select id, invoice_id, status, amount, provider, reference from payment where id = ${paymentId} and deleted_at is null for update`);
    if (!pay) throw notFound('Payment not found');
    if (pay.invoice_id) throw conflict('This payment is already matched to an invoice');
    if (pay.status !== 'SUCCEEDED') throw conflict('Only received payments can be matched');
    const amount = BigInt(pay.amount?.amountMinor ?? '0');
    if (pay.amount?.currencyCode !== inv.currency) throw unprocessable(`Payment currency ${pay.amount?.currencyCode} does not match the invoice currency ${inv.currency}`);
    if (amount > minorOf(inv.balance_due)) throw unprocessable('The payment is larger than the balance due', [{ field: 'invoiceId', message: `Balance due is ${minorOf(inv.balance_due)}` }]);
    await tx.execute(sql`update payment set invoice_id = ${invoiceId}, programme_id = ${inv.programme_id}, updated_at = now() where id = ${paymentId}`);
    await this.docs.recomputeBalance(tx, invoiceId);
    const after = await this.invoice(tx, invoiceId);
    await writeTimeline(tx, ctx, { name: 'payment.received', targetObject: 'invoice', targetId: invoiceId, properties: { paymentId, amountMinor: amount.toString(), currency: inv.currency, provider: pay.provider, reference: pay.reference } });
    if (inv.company_id) await writeTimeline(tx, ctx, { name: 'payment.received', targetObject: 'company', targetId: inv.company_id, properties: { invoiceId, amountMinor: amount.toString(), currency: inv.currency } });
    await this.outbox.emitFor(tx, ctx.tenantId, ctx.actor, { type: 'payment.matched', object: 'payment', recordId: paymentId, payload: { invoiceId, amountMinor: amount.toString(), currency: inv.currency } });
    if (after.status === 'PAID' && inv.status !== 'PAID') await this.outbox.emitFor(tx, ctx.tenantId, ctx.actor, { type: 'invoice.paid', object: 'invoice', recordId: invoiceId, payload: { number: inv.invoice_number } });
    return { invoiceStatus: after.status, companyId: inv.company_id, number: inv.invoice_number };
  }

  async recordManualPayment(ctx: RequestContext, invoiceId: string, input: { amountMinor: string; method?: string; reference?: string; paidAt?: string }) {
    return this.t(ctx, async (tx) => {
      const inv = await this.invoice(tx, invoiceId);
      if (!['ISSUED', 'PARTIALLY_PAID'].includes(inv.status)) throw conflict('Payments can only be recorded against issued, unpaid invoices');
      const balance = minorOf(inv.balance_due);
      const amount = BigInt(input.amountMinor);
      if (amount > balance) throw unprocessable('The payment is larger than the balance due', [{ field: 'amountMinor', message: `Balance due is ${balance}` }]);
      return this.applyPayment(tx, ctx, { invoiceId, amountMinor: amount, currency: inv.currency, provider: 'manual', reference: input.reference ?? `manual-${uuidv7()}`, method: input.method ?? 'bank_transfer', paidAt: input.paidAt ? new Date(input.paidAt) : undefined });
    });
  }

  async ageing(ctx: RequestContext, asOf = today()) {
    return this.t(ctx, async (tx) => {
      const r = await rows<{ id: string; company_id: string | null; due_date: string | null; balance_due: { amountMinor?: string } | null; currency: string }>(
        tx, sql`select id, company_id, due_date::text, balance_due, currency from invoice where kind = 'INVOICE' and status in ('ISSUED','PARTIALLY_PAID') and deleted_at is null`);
      const built = buildAgeing(r.map((x) => ({ invoiceId: x.id, companyId: x.company_id, dueDate: x.due_date, balanceMinor: minorOf(x.balance_due), currency: x.currency })), asOf);
      const ids = [...new Set(built.rows.flatMap((x) => (x.companyId ? [x.companyId] : [])))];
      const names = ids.length ? await rows<{ id: string; name: string }>(tx, sql`select id, name from company where id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`) : [];
      return { asOf, ...built, companyNames: Object.fromEntries(names.map((n) => [n.id, n.name])) };
    });
  }

  async pdf(ctx: RequestContext, id: string) {
    const d = await this.t(ctx, async (tx) => {
      const inv = await this.invoice(tx, id);
      const lines = await rows<Record<string, unknown>>(tx, sql`select * from invoice_line where invoice_id = ${id} and deleted_at is null order by position, created_at`);
      const company = inv.company_id ? await row<{ name: string }>(tx, sql`select name from company where id = ${inv.company_id}`) : undefined;
      return { inv, lines, company };
    });
    const { inv, lines, company } = d;
    const title = `${inv.kind === 'CREDIT_NOTE' ? 'Credit note' : 'Invoice'} ${inv.invoice_number ?? '(draft)'}`;
    const fallback = buildCommercePdf(title, [['Bill to', company?.name ?? ''], ['Issued', inv.issue_date ?? ''], ['Due', inv.due_date ?? ''], ['Status', inv.status], ['IRN', inv.irn ?? ''], ['PO number', inv.po_number ?? ''], ['Payment terms', termsLabel(inv.payment_terms, inv.payment_terms_days) ?? '']], inv, lines as never, { showBalance: inv.kind === 'INVOICE', footer: inv.notes ?? undefined });
    return this.documents.renderPdf(ctx, { templateKey: inv.kind === 'CREDIT_NOTE' ? 'creditNote' : 'invoice', record: { object: 'invoice', id }, fallback, filename: `${inv.invoice_number ?? 'invoice'}.pdf` });
  }

  /* ---------- e-invoicing ---------- */

  async submitEInvoice(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const inv = await this.invoice(tx, id, true);
      if (!inv.invoice_number || inv.status === 'DRAFT' || inv.status === 'VOID') throw conflict('Issue the invoice before submitting it for e-invoicing');
      if (inv.e_invoice_status === 'ACCEPTED') return { status: 'ACCEPTED', irn: inv.irn, alreadySubmitted: true };
      const s = await this.settings.get(tx);
      const provider = this.einvoiceProviders.find((p) => p.name === s.einvoiceProvider);
      if (!provider) throw unprocessable(`E-invoice provider "${s.einvoiceProvider}" is not available`);
      const lines = await rows<{ description: string | null; quantity: string; line_subtotal: { amountMinor?: string } | null; line_tax: { amountMinor?: string } | null }>(
        tx, sql`select description, quantity::text, line_subtotal, line_tax from invoice_line where invoice_id = ${id} and deleted_at is null order by position`);
      const company = inv.company_id ? await row<{ name: string }>(tx, sql`select name from company where id = ${inv.company_id}`) : undefined;
      const payload = {
        invoiceNumber: inv.invoice_number, issueDate: inv.issue_date ?? today(), currency: inv.currency, totalMinor: minorOf(inv.total).toString(), taxMinor: minorOf(inv.tax_total).toString(),
        sellerTin: s.sellerTin, buyerName: company?.name ?? null,
        lines: lines.map((l) => ({ description: l.description ?? '', quantity: l.quantity, netMinor: minorOf(l.line_subtotal).toString(), taxMinor: minorOf(l.line_tax).toString() })),
      };
      let result;
      try {
        result = await provider.submit(payload);
      } catch (e) {
        await tx.execute(sql`insert into einvoice_submission (tenant_id, invoice_id, provider, status, request, response) values (${ctx.tenantId}, ${id}, ${provider.name}, 'ERROR', ${JSON.stringify(payload)}::jsonb, ${JSON.stringify({ error: (e as Error).message })}::jsonb)`);
        throw unprocessable((e as Error).message);
      }
      await tx.execute(sql`insert into einvoice_submission (tenant_id, invoice_id, provider, status, irn, request, response) values (${ctx.tenantId}, ${id}, ${provider.name}, ${result.status}, ${result.irn}, ${JSON.stringify(payload)}::jsonb, ${JSON.stringify(result.raw)}::jsonb)`);
      await tx.execute(sql`update invoice set irn = ${result.irn}, qr_payload = ${result.qrPayload}, e_invoice_status = ${result.status}, updated_at = now() where id = ${id}`);
      await writeTimeline(tx, ctx, { name: 'invoice.einvoice', targetObject: 'invoice', targetId: id, properties: { status: result.status, irn: result.irn, provider: provider.name } });
      return { status: result.status, irn: result.irn, qrPayload: result.qrPayload, alreadySubmitted: false };
    });
  }

  async einvoiceHistory(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      await this.invoice(tx, id);
      return rows(tx, sql`select id, provider, status, irn, created_at as "createdAt" from einvoice_submission where invoice_id = ${id} order by created_at desc`);
    });
  }

  /* ---------- subscriptions ---------- */

  /** Issues the next invoice for every active subscription whose bill date has arrived. One bad subscription never blocks the rest. */
  async runDueSubscriptions(tenantId: string, on = today()): Promise<{ invoiced: number; failed: number }> {
    const ctx = systemContext(tenantId);
    const due = await this.t(ctx, (tx) => rows<{ id: string }>(tx, sql`select id from subscription where status = 'ACTIVE' and next_bill_date <= ${on}::date and deleted_at is null order by next_bill_date`));
    let invoiced = 0, failed = 0;
    for (const d of due) {
      try {
        if (await this.billSubscription(ctx, d.id, on)) invoiced += 1;
      } catch {
        failed += 1;
      }
    }
    return { invoiced, failed };
  }

  private async billSubscription(ctx: RequestContext, id: string, on: string): Promise<boolean> {
    return this.t(ctx, async (tx) => {
      // skip locked: two workers running at once never bill the same subscription twice.
      const sub = await row<{ id: string; name: string; company_id: string | null; contact_id: string | null; plan_product_id: string; quantity: string; unit_price: { amountMinor?: string } | null; currency: string; interval: Interval; interval_count: number; start_date: string | null; next_bill_date: string; end_date: string | null; tax_inclusive: boolean; payment_terms_days: number }>(
        tx, sql`select id, name, company_id, contact_id, plan_product_id, quantity::text, unit_price, currency, interval, interval_count, start_date::text, next_bill_date::text, end_date::text, tax_inclusive, payment_terms_days
          from subscription where id = ${id} and status = 'ACTIVE' and next_bill_date <= ${on}::date for update skip locked`);
      if (!sub) return false;
      if (sub.end_date && sub.next_bill_date > sub.end_date) {
        await tx.execute(sql`update subscription set status = 'ENDED', updated_at = now() where id = ${id}`);
        return false;
      }
      const anchor = sub.start_date ? Number(sub.start_date.slice(8, 10)) : undefined;
      const line: PricedLineInput = {
        productId: sub.plan_product_id, description: `${sub.name} (${sub.next_bill_date})`, quantity: sub.quantity,
        unitPriceMinor: sub.unit_price?.amountMinor ?? undefined,
      };
      const inv = await this.records.create(tx, ctx, 'invoice', { companyId: sub.company_id, contactId: sub.contact_id, currency: sub.currency, taxInclusive: sub.tax_inclusive, notes: `Subscription ${sub.name}`, paymentTerms: termsFromDays(sub.payment_terms_days).code, paymentTermsDays: sub.payment_terms_days });
      await tx.execute(sql`update invoice set subscription_id = ${id} where id = ${inv.id}`);
      const priced = await this.pricing.priceDocument(tx, { currency: sub.currency, taxInclusive: sub.tax_inclusive, applyWht: false, lines: [line] });
      await this.docs.replaceLines(tx, ctx, 'invoice', inv.id, priced);
      const number = await this.settings.nextNumber(tx, ctx.tenantId, 'invoice');
      await tx.execute(sql`update invoice set status = 'ISSUED', invoice_number = ${number}, issue_date = ${on}::date, due_date = ${addDays(on, sub.payment_terms_days)}::date, public_token = ${randomBytes(24).toString('base64url')} where id = ${inv.id}`);
      await this.docs.recomputeBalance(tx, inv.id);
      await tx.execute(sql`update subscription set next_bill_date = ${nextBillDate(sub.next_bill_date, sub.interval, sub.interval_count, anchor)}::date, last_invoice_id = ${inv.id}, updated_at = now() where id = ${id}`);
      await writeTimeline(tx, ctx, { name: 'invoice.issued', targetObject: 'invoice', targetId: inv.id, properties: { number, subscriptionId: id } });
      await this.outbox.emit(tx, ctx, { type: 'invoice.issued', object: 'invoice', recordId: inv.id, payload: { number, subscriptionId: id, kind: 'INVOICE', companyId: sub.company_id } });
      return true;
    });
  }
}
