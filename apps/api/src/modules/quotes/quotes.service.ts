import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { conflict, notFound, unprocessable } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { CommerceDocsService } from '../billing-docs/commerce-docs.service';
import { checkConfiguration, type ConfigRule } from '../catalog/bundles';
import { CommerceSettingsService } from '../catalog/commerce-settings.service';
import { convertMinor, PricingService, type PricedDocument, type PricedLineInput } from '../catalog/pricing.service';
import { FxService } from '../formula/fx';
import { ApprovalsService } from '../approvals/approvals.service';
import { termsLabel } from '../billing-docs/payment-terms';
import { writeTimeline } from '../workflows/timeline';
import { DOCUMENT_PORT, type DocumentPort } from './document-port';
import { canTransition, isExpired, isOpenForExpiry, needsApproval, type QuoteStatus } from './quote-status';
import { buildCommercePdf } from './render';

export type QuotePriceInput = { currency?: string; priceBookId?: string | null; taxInclusive?: boolean; applyWht?: boolean; lines: PricedLineInput[] };

type QuoteRow = {
  id: string; name: string; quote_number: string | null; status: QuoteStatus; version: number; root_quote_id: string | null; currency: string; price_book_id: string | null;
  opportunity_id: string | null; company_id: string | null; contact_id: string | null; expiry_date: string | null; tax_inclusive: boolean; apply_wht: boolean;
  max_discount_pct: string | null; public_token: string | null; fx_rate: string | null; terms: string | null; po_number: string | null; payment_terms: string | null; payment_terms_days: number | null; total: { amountMinor?: string } | null;
  subtotal: { amountMinor?: string } | null; discount_total: { amountMinor?: string } | null; tax_total: { amountMinor?: string } | null; wht_total: { amountMinor?: string } | null;
};

const today = (): string => new Date().toISOString().slice(0, 10);

/** Serialisable view of a priced document (bigint -> string) for the preview endpoint. */
export function serialisePriced(p: PricedDocument) {
  const s = (n: bigint) => n.toString();
  return {
    currency: p.currency,
    lines: p.lines.map((l) => ({
      productId: l.productId, description: l.description, quantity: l.quantity, unitPriceMinor: s(l.unitPriceMinor), listPriceMinor: s(l.listPriceMinor), discountPct: l.discountPct,
      parentIndex: l.parentIndex, isBundleParent: l.isBundleParent, taxCategory: l.taxCategory, effectiveDiscountPct: l.effectiveDiscountPct,
      discountAmountMinor: s(l.calc.discount), netMinor: s(l.calc.net), taxMinor: s(l.calc.tax), whtMinor: s(l.calc.wht), totalMinor: s(l.calc.total), taxes: [...l.calc.taxes, ...l.calc.whtLines],
    })),
    totals: {
      subtotalMinor: s(p.totals.subtotal), discountTotalMinor: s(p.totals.discountTotal), taxTotalMinor: s(p.totals.taxTotal), whtTotalMinor: s(p.totals.whtTotal),
      totalMinor: s(p.totals.total), amountDueMinor: s(p.totals.amountDue), taxBreakdown: p.totals.taxBreakdown,
    },
    maxDiscountPct: p.maxDiscountPct,
  };
}

@Injectable()
export class QuotesService {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly outbox: OutboxService,
    private readonly docs: CommerceDocsService,
    private readonly pricing: PricingService,
    private readonly settings: CommerceSettingsService,
    private readonly fx: FxService,
    private readonly approvals: ApprovalsService,
    @Inject(DOCUMENT_PORT) private readonly documents: DocumentPort,
  ) {}

  private t<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.dbs.withTenantTx(ctx, fn);
  }

  private async quote(tx: Tx, id: string, lock = false): Promise<QuoteRow> {
    const q = await row<QuoteRow>(tx, lock
      ? sql`select * from quote where id = ${id} and deleted_at is null for update`
      : sql`select * from quote where id = ${id} and deleted_at is null`);
    if (!q) throw notFound('Quote not found');
    return q;
  }

  async price(ctx: RequestContext, input: QuotePriceInput) {
    return this.t(ctx, async (tx) => {
      const s = await this.settings.get(tx);
      const priced = await this.pricing.priceDocument(tx, {
        currency: input.currency ?? s.defaultCurrency, priceBookId: input.priceBookId, taxInclusive: input.taxInclusive ?? s.taxInclusive, applyWht: input.applyWht ?? false,
        lines: await this.pricing.expand(tx, input.lines),
      });
      return serialisePriced(priced);
    });
  }

  /** Locks the exchange rate to the reporting currency on the day of quoting. Returns null when no rate exists. */
  private async lockFxIn(tx: Tx, quoteId: string, currency: string): Promise<{ baseCurrency: string; rate: number | null }> {
    const { corporateCurrency } = await this.fx.getSettings(tx);
    const rate = currency === corporateCurrency ? 1 : await this.fx.convert(tx, 1, currency, corporateCurrency, today());
    await tx.execute(sql`update quote set base_currency = ${corporateCurrency}, fx_rate = ${rate}::numeric, fx_rate_date = ${today()}::date where id = ${quoteId}`);
    return { baseCurrency: corporateCurrency, rate };
  }

  async lockFx(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const q = await this.quote(tx, id, true);
      if (q.status !== 'DRAFT' && q.status !== 'APPROVED') throw conflict('The exchange rate is frozen once a quote has been sent');
      return this.lockFxIn(tx, id, q.currency);
    });
  }

  async createFromOpportunity(ctx: RequestContext, opportunityId: string, o: { name?: string; currency?: string; priceBookId?: string | null; taxInclusive?: boolean; applyWht?: boolean; poNumber?: string; paymentTerms?: string; paymentTermsDays?: number } = {}) {
    return this.t(ctx, async (tx) => {
      const opp = await this.records.get(tx, ctx, 'opportunity', opportunityId);
      const s = await this.settings.get(tx);
      const lineRows = await rows<{ product_id: string | null; description: string | null; quantity: string; unit_price: { amountMinor: string; currencyCode?: string } | null; discount_pct: string }>(
        tx, sql`select product_id, description, quantity::text, unit_price, discount_pct::text from opportunity_product where opportunity_id = ${opportunityId} and deleted_at is null order by position, created_at`);
      const oppCurrency = (opp.amount as { currencyCode?: string } | null)?.currencyCode;
      const currency = o.currency ?? oppCurrency ?? s.defaultCurrency;
      const quote = await this.records.create(tx, ctx, 'quote', {
        name: o.name ?? `${String(opp.name ?? 'Quote')}`, opportunityId, companyId: opp.companyId ?? null, contactId: opp.pointOfContactId ?? null,
        currency, priceBookId: o.priceBookId ?? null, taxInclusive: o.taxInclusive ?? s.taxInclusive, applyWht: o.applyWht ?? false,
        poNumber: o.poNumber?.trim() || null, paymentTerms: o.paymentTerms ?? null, paymentTermsDays: o.paymentTerms === 'CUSTOM' ? (o.paymentTermsDays ?? null) : null,
      });
      await this.tx_setRoot(tx, quote.id);
      if (lineRows.length) {
        const priced = await this.pricing.priceDocument(tx, {
          currency, priceBookId: o.priceBookId, taxInclusive: o.taxInclusive ?? s.taxInclusive, applyWht: o.applyWht ?? false,
          lines: await Promise.all(lineRows.map(async (l): Promise<PricedLineInput> => ({ productId: l.product_id, description: l.description ?? undefined, quantity: l.quantity, unitPriceMinor: await this.carryPrice(tx, l, currency), discountPct: l.discount_pct }))),
        });
        await this.docs.replaceLines(tx, ctx, 'quote', quote.id, priced);
        await tx.execute(sql`update quote set max_discount_pct = ${priced.maxDiscountPct.toFixed(2)}::numeric where id = ${quote.id}`);
      }
      await this.lockFxIn(tx, quote.id, currency);
      await writeTimeline(tx, ctx, { name: 'quote.created', targetObject: 'opportunity', targetId: opportunityId, properties: { quoteId: quote.id } });
      return this.records.get(tx, ctx, 'quote', quote.id);
    });
  }

  /** A price typed on the opportunity line is kept only when it is already in the quote currency; otherwise the product is re-priced (or the manual price converted). */
  private async carryPrice(tx: Tx, l: { product_id: string | null; unit_price: { amountMinor: string; currencyCode?: string } | null }, currency: string): Promise<string | null> {
    const p = l.unit_price;
    if (!p) return null;
    if (!p.currencyCode || p.currencyCode === currency) return p.amountMinor;
    if (l.product_id) return null;
    const rate = await this.fx.convert(tx, 1, p.currencyCode, currency, today());
    if (rate === null) throw unprocessable(`No exchange rate from ${p.currencyCode} to ${currency}`);
    return convertMinor(BigInt(p.amountMinor), rate).toString();
  }

  private async tx_setRoot(tx: Tx, id: string): Promise<void> {
    await tx.execute(sql`update quote set root_quote_id = id where id = ${id} and root_quote_id is null`);
  }

  async setLines(ctx: RequestContext, id: string, lines: PricedLineInput[]) {
    return this.t(ctx, async (tx) => {
      const q = await this.quote(tx, id, true);
      if (q.status !== 'DRAFT') throw conflict(`A ${q.status.toLowerCase().replace(/_/g, ' ')} quote cannot be edited. Create a new version instead.`);
      const expanded = await this.pricing.expand(tx, lines);
      const priced = await this.pricing.priceDocument(tx, {
        currency: q.currency, priceBookId: q.price_book_id, taxInclusive: q.tax_inclusive, applyWht: q.apply_wht, lines: expanded, fxRate: q.fx_rate ? Number(q.fx_rate) : undefined,
      });
      const rules = await rows<{ rule_type: string; product_id: string; target_product_id: string; message: string | null }>(tx, sql`select rule_type, product_id, target_product_id, message from product_rule where is_active and deleted_at is null`);
      const violations = checkConfiguration(priced.lines.flatMap((l) => (l.productId ? [l.productId] : [])), rules.map((r): ConfigRule => ({ ruleType: r.rule_type as ConfigRule['ruleType'], productId: r.product_id, targetProductId: r.target_product_id, message: r.message ?? undefined })));
      if (violations.length) throw unprocessable('The product selection breaks configuration rules', violations.map((v) => ({ field: 'lines', message: v.message })));
      await this.docs.replaceLines(tx, ctx, 'quote', id, priced);
      await tx.execute(sql`update quote set max_discount_pct = ${priced.maxDiscountPct.toFixed(2)}::numeric where id = ${id}`);
      return { quote: await this.records.get(tx, ctx, 'quote', id), pricing: serialisePriced(priced) };
    });
  }

  async lines(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      await this.quote(tx, id);
      return rows(tx, sql`select id, product_id as "productId", parent_line_id as "parentLineId", description, quantity::text as quantity, unit_price as "unitPrice", discount_pct::text as "discountPct",
        discount_amount as "discountAmount", tax_category as "taxCategory", line_subtotal as "lineSubtotal", line_tax as "lineTax", line_total as "lineTotal", taxes, is_bundle_parent as "isBundleParent"
        from quote_line where quote_id = ${id} and deleted_at is null order by position, created_at`);
    });
  }

  /* ---------- status machine ---------- */

  private async move(tx: Tx, ctx: Pick<RequestContext, 'tenantId' | 'actor' | 'userName'>, q: QuoteRow, to: QuoteStatus, extra: { sentAt?: boolean; respondedAt?: boolean; note?: string | null } = {}): Promise<void> {
    if (!canTransition(q.status, to)) throw conflict(`A quote cannot go from ${q.status} to ${to}`);
    const res = await row<{ id: string }>(tx, sql`update quote set status = ${to},
      sent_at = case when ${!!extra.sentAt} then now() else sent_at end, responded_at = case when ${!!extra.respondedAt} then now() else responded_at end,
      response_note = coalesce(${extra.note ?? null}, response_note), updated_at = now() where id = ${q.id} and status = ${q.status} returning id`);
    if (!res) throw conflict('The quote changed while you were working on it. Reload and retry.');
    await writeTimeline(tx, ctx, { name: `quote.${to.toLowerCase().replace(/_/g, '-')}`, targetObject: 'quote', targetId: q.id, properties: { from: q.status, to, number: q.quote_number } });
    if (q.opportunity_id) await writeTimeline(tx, ctx, { name: `quote.${to.toLowerCase().replace(/_/g, '-')}`, targetObject: 'opportunity', targetId: q.opportunity_id, properties: { quoteId: q.id, number: q.quote_number } });
    await this.outbox.emitFor(tx, ctx.tenantId, ctx.actor, { type: `quote.${to.toLowerCase()}`, object: 'quote', recordId: q.id, payload: { from: q.status, to, number: q.quote_number, total: q.total, opportunityId: q.opportunity_id } });
  }

  /** The approval gate (S5): a large discount routes through the configured approval process, otherwise the quote is approved outright. */
  async submit(ctx: RequestContext, id: string) {
    const gate = await this.t(ctx, async (tx) => {
      const q = await this.quote(tx, id, true);
      if (q.status !== 'DRAFT') throw conflict('Only draft quotes can be submitted');
      const lines = await row<{ n: string }>(tx, sql`select count(*)::text as n from quote_line where quote_id = ${id} and deleted_at is null`);
      if (!Number(lines!.n)) throw unprocessable('Add at least one line before submitting');
      const s = await this.settings.get(tx);
      if (!needsApproval(q.max_discount_pct === null ? null : Number(q.max_discount_pct), s.discountThresholdPct)) {
        await this.move(tx, ctx, q, 'APPROVED');
        return { needsApproval: false as const, processId: null };
      }
      if (!s.discountApprovalProcessId) throw unprocessable('This quote needs discount approval but no approval process is configured (set discountApprovalProcessId in commerce settings)');
      await this.move(tx, ctx, q, 'IN_REVIEW');
      return { needsApproval: true as const, processId: s.discountApprovalProcessId };
    });
    if (!gate.needsApproval) return { status: 'APPROVED' as const, approvalRequestId: null };
    try {
      const { requestId } = await this.approvals.submit(ctx, { object: 'quote', recordId: id, processId: gate.processId! });
      await this.t(ctx, (tx) => tx.execute(sql`update quote set approval_request_id = ${requestId} where id = ${id}`));
      return { status: 'IN_REVIEW' as const, approvalRequestId: requestId };
    } catch (e) {
      // The process refused (entry criteria, unknown id...): put the quote back so it is not stuck in review.
      await this.t(ctx, (tx) => tx.execute(sql`update quote set status = 'DRAFT' where id = ${id} and status = 'IN_REVIEW'`));
      throw e;
    }
  }

  /** Approval outcome from S5. System-initiated, so it bypasses the generic-write protection. */
  async applyApproval(tenantId: string, quoteId: string, approved: boolean): Promise<void> {
    const ctx = systemContext(tenantId);
    await this.t(ctx, async (tx) => {
      const q = await row<QuoteRow>(tx, sql`select * from quote where id = ${quoteId} for update`);
      if (!q || q.status !== 'IN_REVIEW') return;
      await this.move(tx, ctx, q, approved ? 'APPROVED' : 'DRAFT', { note: approved ? null : 'Discount approval rejected' });
    });
  }

  async send(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const q = await this.quote(tx, id, true);
      if (q.status === 'DRAFT') {
        const s = await this.settings.get(tx);
        if (needsApproval(q.max_discount_pct === null ? null : Number(q.max_discount_pct), s.discountThresholdPct)) throw unprocessable('This quote needs discount approval. Submit it for approval first.');
      } else if (q.status !== 'APPROVED') {
        throw conflict(`A ${q.status.toLowerCase().replace(/_/g, ' ')} quote cannot be sent`);
      }
      if (isExpired(q.expiry_date, today())) throw unprocessable('The quote has already expired. Create a new version with a later expiry date.');
      const token = q.public_token ?? randomBytes(24).toString('base64url');
      await tx.execute(sql`update quote set public_token = ${token} where id = ${id}`);
      await this.lockFxIn(tx, id, q.currency);
      await this.move(tx, ctx, q, 'SENT', { sentAt: true });
      return { status: 'SENT', publicToken: token, publicPath: `/public/quotes/${ctx.tenantId}/${token}` };
    });
  }

  /** New version: copies the quote and lines into a draft v+1; the previous version is closed as superseded. */
  async revise(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const q = await this.quote(tx, id, true);
      // An accepted quote stays as signed; duplicating it starts a v2 draft without touching the accepted record.
      const next = await this.records.create(tx, ctx, 'quote', {
        name: q.name, opportunityId: q.opportunity_id, companyId: q.company_id, contactId: q.contact_id, currency: q.currency, priceBookId: q.price_book_id,
        taxInclusive: q.tax_inclusive, applyWht: q.apply_wht, terms: q.terms,
        poNumber: q.po_number, paymentTerms: q.payment_terms, paymentTermsDays: q.payment_terms_days,
      });
      const root = q.root_quote_id ?? q.id;
      // Keep the visible number's base: v2 of Q-00001 shares the root and bumps the version.
      await tx.execute(sql`update quote set version = ${q.version + 1}, root_quote_id = ${root}, supersedes_quote_id = ${q.id}, updated_at = now() where id = ${next.id}`);
      await tx.execute(sql`update quote set root_quote_id = ${root} where id = ${q.id} and root_quote_id is null`);
      await this.docs.copyLines(tx, ctx, 'quote', id, 'quote', next.id);
      await tx.execute(sql`update quote set max_discount_pct = ${q.max_discount_pct}::numeric where id = ${next.id}`);
      await this.lockFxIn(tx, next.id, q.currency);
      if (isOpenForExpiry(q.status) || q.status === 'IN_REVIEW') {
        await tx.execute(sql`update quote set status = 'EXPIRED', response_note = ${`Superseded by version ${q.version + 1}`}, updated_at = now() where id = ${id}`);
        await writeTimeline(tx, ctx, { name: 'quote.expired', targetObject: 'quote', targetId: id, properties: { supersededBy: next.id } });
      }
      return this.records.get(tx, ctx, 'quote', next.id);
    });
  }

  async versions(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const q = await this.quote(tx, id);
      return rows(tx, sql`select id, quote_number as "quoteNumber", version, status, total, created_at as "createdAt" from quote where coalesce(root_quote_id, id) = ${q.root_quote_id ?? q.id} and deleted_at is null order by version`);
    });
  }

  /** Nightly: open quotes past their expiry date lapse. */
  async expireDue(tenantId: string, on = today()): Promise<number> {
    const ctx = systemContext(tenantId);
    return this.t(ctx, async (tx) => {
      const due = await rows<QuoteRow>(tx, sql`select * from quote where status in ('DRAFT','APPROVED','SENT') and expiry_date < ${on}::date and deleted_at is null for update`);
      for (const q of due) await this.move(tx, ctx, q, 'EXPIRED');
      return due.length;
    });
  }

  /* ---------- documents ---------- */

  async pdf(ctx: RequestContext, id: string) {
    const data = await this.t(ctx, async (tx) => {
      const q = await this.quote(tx, id);
      const lines = await rows<Record<string, unknown>>(tx, sql`select * from quote_line where quote_id = ${id} and deleted_at is null order by position, created_at`);
      const company = q.company_id ? await row<{ name: string }>(tx, sql`select name from company where id = ${q.company_id}`) : undefined;
      return { q, lines, company };
    });
    const { q, lines, company } = data;
    const fallback = buildCommercePdf(`Quote ${q.quote_number ?? ''}`.trim(), [['Customer', company?.name ?? ''], ['Version', String(q.version)], ['Valid until', q.expiry_date ?? ''], ['Status', q.status], ['Currency', q.currency], ['PO number', q.po_number ?? ''], ['Payment terms', termsLabel(q.payment_terms, q.payment_terms_days) ?? '']], q,
      lines as never, { footer: q.terms ?? undefined });
    return this.documents.renderPdf(ctx, { templateKey: 'quote', record: { object: 'quote', id }, fallback, filename: `${q.quote_number ?? 'quote'}.pdf` });
  }

  async publicLink(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const q = await this.quote(tx, id, true);
      if (q.status === 'DRAFT' || q.status === 'IN_REVIEW') throw conflict('Only approved or sent quotes can be shared');
      const token = q.public_token ?? randomBytes(24).toString('base64url');
      if (!q.public_token) await tx.execute(sql`update quote set public_token = ${token} where id = ${id}`);
      return { publicToken: token, publicPath: `/public/quotes/${ctx.tenantId}/${token}` };
    });
  }

  /* ---------- public view (no login; the token is the credential) ---------- */

  private async byToken(tx: Tx, token: string): Promise<QuoteRow> {
    const q = await row<QuoteRow>(tx, sql`select * from quote where public_token = ${token} and deleted_at is null`);
    if (!q || q.status === 'DRAFT' || q.status === 'IN_REVIEW') throw notFound();
    return q;
  }

  async publicView(tenantId: string, token: string) {
    const ctx = systemContext(tenantId);
    return this.t(ctx, async (tx) => {
      const q = await this.byToken(tx, token);
      const expired = q.status === 'SENT' && isExpired(q.expiry_date, today());
      // A view is logged at most every five minutes, so refreshes do not inflate the count.
      const recent = await row<{ n: string }>(tx, sql`select count(*)::text as n from timeline_activity where target_object = 'quote' and target_id = ${q.id} and name = 'quote.viewed' and happened_at > now() - interval '5 minutes'`);
      if (!Number(recent?.n ?? 0)) await writeTimeline(tx, { ...ctx, userName: 'Customer (public link)' }, { name: 'quote.viewed', targetObject: 'quote', targetId: q.id, properties: { number: q.quote_number } });
      const lines = await rows<Record<string, unknown>>(tx, sql`select description, quantity::text as quantity, unit_price as "unitPrice", discount_pct::text as "discountPct", line_total as "lineTotal", parent_line_id as "parentLineId" from quote_line where quote_id = ${q.id} and deleted_at is null order by position, created_at`);
      return {
        number: q.quote_number, name: q.name, status: expired ? 'EXPIRED' : q.status, version: q.version, currency: q.currency, expiryDate: q.expiry_date, terms: q.terms, poNumber: q.po_number, paymentTerms: q.payment_terms, paymentTermsDays: q.payment_terms_days, paymentTermsLabel: termsLabel(q.payment_terms, q.payment_terms_days),
        subtotal: q.subtotal, discountTotal: q.discount_total, taxTotal: q.tax_total, total: q.total, lines, canRespond: q.status === 'SENT' && !expired,
      };
    });
  }

  async publicPdf(tenantId: string, token: string) {
    const ctx = systemContext(tenantId);
    const q = await this.t(ctx, (tx) => this.byToken(tx, token));
    return this.pdf(ctx, q.id);
  }

  async publicRespond(tenantId: string, token: string, decision: 'accept' | 'reject', note?: string) {
    const ctx = systemContext(tenantId, { type: 'system', id: '00000000-0000-0000-0000-000000000000' });
    return this.t({ ...ctx, userName: 'Customer (public link)' }, async (tx) => {
      const q = await row<QuoteRow>(tx, sql`select * from quote where public_token = ${token} and deleted_at is null for update`);
      if (!q || q.status === 'DRAFT' || q.status === 'IN_REVIEW') throw notFound();
      if (q.status !== 'SENT') throw conflict(`This quote has already been ${q.status.toLowerCase()}`);
      if (isExpired(q.expiry_date, today())) throw conflict('This quote has expired');
      await this.move(tx, { ...ctx, userName: 'Customer (public link)' }, q, decision === 'accept' ? 'ACCEPTED' : 'REJECTED', { respondedAt: true, note: note ?? null });
      return { status: decision === 'accept' ? 'ACCEPTED' : 'REJECTED' };
    });
  }

}
