import { Injectable, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { uuidv7 } from '@kasuwa/shared';
import { row, rows, type Tx } from '../../core/db/db.service';
import { notFound } from '../../core/http/problem';
import { RecordWriteHookRegistry, type RecordWriteHookInput } from '../../core/records/write-hooks';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { CommerceSettingsService, type NumberKind } from '../catalog/commerce-settings.service';
import { calcLine } from '../catalog/tax';
import { minorOf, money, mulQty, parseQty, pctToBps } from '../catalog/money';
import { PricingService, type PricedDocument } from '../catalog/pricing.service';

export type DocKind = 'quote' | 'salesOrder' | 'invoice' | 'purchaseOrder';

type DocConfig = { table: string; lineTable: string; fk: string; lineObject: string; fkField: string; numberKind?: NumberKind; numberField?: string; editableStatuses: string[] };

/** The four priced document types share one line/total pipeline. */
export const DOCS: Record<DocKind, DocConfig> = {
  quote: { table: 'quote', lineTable: 'quote_line', fk: 'quote_id', fkField: 'quoteId', lineObject: 'quoteLine', numberKind: 'quote', numberField: 'quoteNumber', editableStatuses: ['DRAFT'] },
  salesOrder: { table: 'sales_order', lineTable: 'sales_order_line', fk: 'sales_order_id', fkField: 'salesOrderId', lineObject: 'salesOrderLine', numberKind: 'order', numberField: 'orderNumber', editableStatuses: ['DRAFT'] },
  invoice: { table: 'invoice', lineTable: 'invoice_line', fk: 'invoice_id', fkField: 'invoiceId', lineObject: 'invoiceLine', editableStatuses: ['DRAFT'] },
  purchaseOrder: { table: 'purchase_order', lineTable: 'purchase_order_line', fk: 'purchase_order_id', fkField: 'purchaseOrderId', lineObject: 'purchaseOrderLine', numberKind: 'po', numberField: 'poNumber', editableStatuses: ['DRAFT'] },
};

const LINE_OBJECTS = new Map(Object.entries(DOCS).map(([k, v]) => [v.lineObject, k as DocKind]));

const unprocessable = (field: string, message: string) => new UnprocessableEntityException({ message, errors: [{ field, message }] });

type ParentRow = { id: string; status: string; currency: string; tax_inclusive: boolean; apply_wht: boolean; price_book_id?: string | null; fx_rate?: string | null };

/** Fields on invoices that only the billing services may change (they write with SQL, not through the records API). */
const INVOICE_PROTECTED = ['invoiceNumber', 'kind', 'status', 'amountPaid', 'balanceDue', 'irn', 'qrPayload', 'eInvoiceStatus', 'creditedInvoiceId', 'publicToken', 'subtotal', 'discountTotal', 'taxTotal', 'whtTotal', 'total'];
const QUOTE_PROTECTED = ['status', 'publicToken', 'approvalRequestId', 'subtotal', 'discountTotal', 'taxTotal', 'whtTotal', 'total', 'version', 'rootQuoteId', 'supersedesQuoteId', 'sentAt', 'respondedAt'];
const PAYMENT_PROTECTED = ['status', 'amount', 'provider', 'reference', 'paidAt', 'raw', 'invoiceId'];

@Injectable()
export class CommerceDocsService implements OnModuleInit {
  constructor(
    private readonly records: RecordsService,
    private readonly hooks: RecordWriteHookRegistry,
    private readonly settings: CommerceSettingsService,
    private readonly pricing: PricingService,
  ) {}

  onModuleInit(): void {
    this.hooks.register({ id: 'commerce-lines', objects: [...LINE_OBJECTS.keys(), 'opportunityProduct'], ops: ['create', 'update', 'delete'], order: 60, run: (i) => this.lineHook(i) });
    this.hooks.register({ id: 'commerce-docs', objects: Object.keys(DOCS), ops: ['create', 'update', 'delete'], order: 60, run: (i) => this.docHook(i) });
    this.hooks.register({ id: 'commerce-payments', objects: ['payment', 'paymentLink'], ops: ['create', 'update'], order: 60, run: (i) => this.paymentHook(i) });
  }

  /* ---------- write hooks ---------- */

  private isService(i: RecordWriteHookInput): boolean {
    return i.ctx.actor.type === 'system';
  }

  private async docHook(i: RecordWriteHookInput): Promise<void> {
    const kind = i.object as DocKind;
    const cfg = DOCS[kind];
    if (i.op === 'create') {
      const s = await this.settings.get(i.tx);
      const sys = i.system!;
      if (cfg.numberKind && cfg.numberField && !i.patch[cfg.numberField]) sys[cfg.numberField] = await this.settings.nextNumber(i.tx, i.ctx.tenantId, cfg.numberKind);
      if (!i.patch.currency) sys.currency = s.defaultCurrency;
      if (i.patch.taxInclusive === undefined) sys.taxInclusive = s.taxInclusive;
      if (kind === 'quote' && !i.patch.expiryDate) sys.expiryDate = new Date(Date.now() + s.quoteValidityDays * 86_400_000).toISOString().slice(0, 10);
      if (kind === 'quote') {
        sys.status = 'DRAFT';
        sys.version = 1;
      }
      if (kind === 'invoice') {
        sys.status = 'DRAFT';
        if (!i.patch.kind) sys.kind = 'INVOICE';
      }
      if (kind === 'invoice' || kind === 'quote') {
        for (const f of kind === 'invoice' ? INVOICE_PROTECTED : QUOTE_PROTECTED) {
          if (f in i.patch && !this.isService(i) && !['status', 'kind'].includes(f)) throw unprocessable(f, `${f} is set by the system`);
        }
        delete i.patch.status;
      }
      return;
    }
    if (this.isService(i)) return;
    if (i.op === 'delete' && i.before && kind !== 'purchaseOrder' && !cfg.editableStatuses.includes(String(i.before.status))) {
      throw unprocessable('', `A ${kind} that is ${String(i.before.status)} cannot be deleted`);
    }
    if (i.op !== 'update') return;
    if (kind === 'invoice' || kind === 'quote') {
      for (const f of kind === 'invoice' ? INVOICE_PROTECTED : QUOTE_PROTECTED) {
        if (f in i.patch) throw unprocessable(f, `${f} cannot be edited directly; use the ${kind} actions`);
      }
    }
    const status = String(i.before?.status ?? '');
    if (i.before && ['invoice', 'quote', 'salesOrder'].includes(kind) && !cfg.editableStatuses.includes(status)) {
      // Issued documents are frozen apart from a few harmless fields.
      const free = new Set(['notes', 'dueDate', 'terms', 'expiryDate', 'position', 'responseNote', 'orderDate', 'poNumber', 'remindersEnabled']);
      for (const f of Object.keys(i.patch)) if (!free.has(f) && !(kind === 'salesOrder' && f === 'status')) throw unprocessable(f, `A ${status.toLowerCase().replace(/_/g, ' ')} ${kind} can no longer be changed`);
    }
  }

  private async paymentHook(i: RecordWriteHookInput): Promise<void> {
    if (this.isService(i)) return;
    if (i.object === 'payment') {
      // Payments are created by gateways, webhooks and POST /invoices/:id/payments, never by hand.
      if (i.op === 'create') throw unprocessable('', 'Record payments with POST /invoices/:id/payments');
      for (const f of PAYMENT_PROTECTED) if (f in i.patch) throw unprocessable(f, `${f} cannot be edited`);
    } else if (i.op === 'create') {
      throw unprocessable('', 'Create payment links with POST /payment-links');
    } else if ('status' in i.patch || 'url' in i.patch || 'amount' in i.patch) {
      throw unprocessable('', 'Payment links cannot be edited');
    }
  }

  private async lineHook(i: RecordWriteHookInput): Promise<void> {
    const { tx } = i;
    const merged: Record<string, unknown> = { ...(i.before ?? {}), ...i.patch };

    if (i.object === 'opportunityProduct') {
      if (i.op === 'delete') return;
      await this.opportunityLine(i, merged);
      return;
    }
    const kind = LINE_OBJECTS.get(i.object)!;
    const cfg = DOCS[kind];
    const parentId = String(merged[cfg.fkField] ?? '');
    if (!parentId) return;
    const parent = await row<ParentRow>(tx, sql`select id, status, currency, tax_inclusive, apply_wht ${kind === 'quote' ? sql`, price_book_id, fx_rate::text` : sql``} from ${sql.identifier(cfg.table)} where id = ${parentId}`);
    if (!parent) throw unprocessable(cfg.fkField, 'Parent document not found');
    if (!this.isService(i) && !cfg.editableStatuses.includes(parent.status) && kind !== 'purchaseOrder') {
      throw unprocessable(cfg.fkField, `Lines of a ${parent.status.toLowerCase().replace(/_/g, ' ')} ${kind} cannot be changed`);
    }
    if (i.op === 'delete') return;

    let unit = merged.unitPrice as { amountMinor?: string } | null | undefined;
    const sys = i.system!;
    let sched = 0n;
    if (!unit?.amountMinor && merged.productId) {
      const price = await this.pricing.priceProduct(tx, { productId: String(merged.productId), priceBookId: parent.price_book_id ?? null, currency: parent.currency, quantity: String(merged.quantity ?? 1), fxRate: parent.fx_rate ? Number(parent.fx_rate) : undefined });
      unit = money(BigInt(price.unitPriceMinor), parent.currency);
      sys.unitPrice = unit;
      sched = BigInt(price.scheduleDiscountMinor);
      if (!merged.taxCategory) sys.taxCategory = price.taxCategory;
    }
    if (!unit?.amountMinor) throw unprocessable('unitPrice', 'A line needs a product with a price, or a unit price');
    let bps: number;
    try {
      bps = pctToBps(merged.discountPct as string | number | undefined);
    } catch (e) {
      throw unprocessable('discountPct', (e as Error).message);
    }
    const rules = await this.settings.taxRules(tx);
    const category = String(sys.taxCategory ?? merged.taxCategory ?? 'STANDARD');
    let calc;
    try {
      calc = calcLine({ quantity: parseQty(String(merged.quantity ?? 1)), unitMinor: BigInt(unit.amountMinor), scheduleDiscountMinor: sched, manualDiscountBps: bps, taxCategory: category }, rules, { taxInclusive: parent.tax_inclusive, applyWht: parent.apply_wht });
    } catch (e) {
      throw unprocessable('quantity', (e as Error).message);
    }
    const cur = parent.currency;
    sys.discountAmount = money(calc.discount, cur);
    sys.lineSubtotal = money(calc.net, cur);
    sys.lineTax = money(calc.tax, cur);
    sys.lineTotal = money(calc.total, cur);
    sys.taxes = [...calc.taxes, ...calc.whtLines];
  }

  private async opportunityLine(i: RecordWriteHookInput, merged: Record<string, unknown>): Promise<void> {
    let unit = merged.unitPrice as { amountMinor?: string; currencyCode?: string } | null | undefined;
    const sys = i.system!;
    const s = await this.settings.get(i.tx);
    if (!unit?.amountMinor && merged.productId) {
      const price = await this.pricing.priceProduct(i.tx, { productId: String(merged.productId), quantity: String(merged.quantity ?? 1) });
      unit = money(BigInt(price.unitPriceMinor), price.currency);
      sys.unitPrice = unit;
    }
    if (!unit?.amountMinor) throw unprocessable('unitPrice', 'A line needs a product with a price, or a unit price');
    let bps: number;
    try {
      bps = pctToBps(merged.discountPct as string | number | undefined);
    } catch (e) {
      throw unprocessable('discountPct', (e as Error).message);
    }
    const gross = mulQty(BigInt(unit.amountMinor), parseQty(String(merged.quantity ?? 1)));
    sys.lineTotal = money(gross - (gross * BigInt(bps)) / 10_000n, unit.currencyCode ?? s.defaultCurrency);
  }

  /* ---------- persistence helpers ---------- */

  async load(tx: Tx, kind: DocKind, id: string): Promise<Record<string, unknown>> {
    const cfg = DOCS[kind];
    const r = await row<Record<string, unknown>>(tx, sql`select * from ${sql.identifier(cfg.table)} where id = ${id} and deleted_at is null`);
    if (!r) throw notFound(`${kind} not found`);
    return r;
  }

  /** Replaces all lines of a document with the priced ones (parents are created before their children). */
  async replaceLines(tx: Tx, ctx: RequestContext, kind: DocKind, docId: string, priced: PricedDocument): Promise<void> {
    const cfg = DOCS[kind];
    await tx.execute(sql`delete from ${sql.identifier(cfg.lineTable)} where ${sql.identifier(cfg.fk)} = ${docId}`);
    const ids: string[] = [];
    for (const [idx, l] of priced.lines.entries()) {
      const rec = await this.records.create(tx, { ...ctx, actor: ctx.actor }, cfg.lineObject, this.lineBody(cfg, docId, l, priced.currency, l.parentIndex != null ? ids[l.parentIndex] : undefined, idx));
      ids.push(rec.id);
    }
    await this.recompute(tx, kind, docId);
  }

  private lineBody(cfg: DocConfig, docId: string, l: PricedDocument['lines'][number], currency: string, parentLineId: string | undefined, position: number): Record<string, unknown> {
    return {
      [cfg.fkField]: docId, productId: l.productId, parentLineId: parentLineId ?? null, description: l.description, quantity: l.quantity,
      unitPrice: money(l.unitPriceMinor, currency), discountPct: l.discountPct, taxCategory: l.taxCategory, isBundleParent: l.isBundleParent, position,
    };
  }

  /** Re-derives document totals from stored lines. Idempotent; safe to call from event handlers. */
  async recompute(tx: Tx, kind: DocKind, id: string): Promise<void> {
    const cfg = DOCS[kind];
    const doc = await row<{ currency: string }>(tx, sql`select currency from ${sql.identifier(cfg.table)} where id = ${id}`);
    if (!doc) return;
    const lines = await rows<{ quantity: string; unit_price: { amountMinor?: string } | null; discount_amount: { amountMinor?: string } | null; line_subtotal: { amountMinor?: string } | null; line_tax: { amountMinor?: string } | null; taxes: { kind: string; amountMinor: string }[] | null }>(
      tx, sql`select quantity::text, unit_price, discount_amount, line_subtotal, line_tax, taxes from ${sql.identifier(cfg.lineTable)} where ${sql.identifier(cfg.fk)} = ${id} and deleted_at is null`);
    let subtotal = 0n, disc = 0n, tax = 0n, wht = 0n;
    let maxDisc = 0;
    for (const l of lines) {
      const gross = mulQty(minorOf(l.unit_price), parseQty(l.quantity));
      if (gross > 0n) maxDisc = Math.max(maxDisc, Number((minorOf(l.discount_amount) * 10_000n) / gross) / 100);
      subtotal += minorOf(l.line_subtotal);
      disc += minorOf(l.discount_amount);
      tax += minorOf(l.line_tax);
      for (const t of l.taxes ?? []) if (t.kind === 'WHT') wht += BigInt(t.amountMinor);
    }
    const cur = doc.currency;
    const total = subtotal + tax;
    await tx.execute(sql`update ${sql.identifier(cfg.table)} set subtotal = ${JSON.stringify(money(subtotal, cur))}::jsonb, discount_total = ${JSON.stringify(money(disc, cur))}::jsonb,
      tax_total = ${JSON.stringify(money(tax, cur))}::jsonb, wht_total = ${JSON.stringify(money(wht, cur))}::jsonb, total = ${JSON.stringify(money(total, cur))}::jsonb,
      updated_at = now() where id = ${id}`);
    if (kind === 'quote') await tx.execute(sql`update quote set max_discount_pct = ${maxDisc.toFixed(2)}::numeric where id = ${id}`);
    if (kind === 'invoice') await this.recomputeBalance(tx, id);
  }

  /** balance = total - withholding - payments - issued credit notes. Also moves ISSUED / PARTIALLY_PAID / PAID accordingly. */
  async recomputeBalance(tx: Tx, invoiceId: string): Promise<void> {
    const inv = await row<{ status: string; kind: string; currency: string; total: { amountMinor?: string } | null; wht_total: { amountMinor?: string } | null }>(tx, sql`select status, kind, currency, total, wht_total from invoice where id = ${invoiceId}`);
    if (!inv) return;
    const paid = await row<{ s: string }>(tx, sql`select coalesce(sum((amount->>'amountMinor')::bigint), 0)::text as s from payment where invoice_id = ${invoiceId} and status = 'SUCCEEDED' and deleted_at is null`);
    const credits = await row<{ s: string }>(tx, sql`select coalesce(sum((total->>'amountMinor')::bigint), 0)::text as s from invoice where credited_invoice_id = ${invoiceId} and kind = 'CREDIT_NOTE' and status = 'ISSUED' and deleted_at is null`);
    const total = minorOf(inv.total);
    const settled = BigInt(paid!.s) + BigInt(credits!.s);
    const balance = total - minorOf(inv.wht_total) - settled;
    let status = inv.status;
    if (['ISSUED', 'PARTIALLY_PAID', 'PAID'].includes(inv.status) && inv.kind === 'INVOICE') status = balance <= 0n ? 'PAID' : settled > 0n ? 'PARTIALLY_PAID' : 'ISSUED';
    await tx.execute(sql`update invoice set amount_paid = ${JSON.stringify(money(BigInt(paid!.s), inv.currency))}::jsonb, balance_due = ${JSON.stringify(money(inv.kind === 'CREDIT_NOTE' ? 0n : balance, inv.currency))}::jsonb,
      status = ${status}, updated_at = now() where id = ${invoiceId}`);
  }

  /** Copies the stored lines of one document onto another (quote -> order, order -> invoice). Totals follow via recompute. */
  async copyLines(tx: Tx, ctx: RequestContext, from: DocKind, fromId: string, to: DocKind, toId: string): Promise<number> {
    const f = DOCS[from];
    const t = DOCS[to];
    const src = await rows<Record<string, unknown>>(tx, sql`select * from ${sql.identifier(f.lineTable)} where ${sql.identifier(f.fk)} = ${fromId} and deleted_at is null order by position, created_at`);
    const idMap = new Map<string, string>();
    for (const l of src) idMap.set(String(l.id), uuidv7());
    const actor = JSON.stringify({ source: ctx.actor.type === 'user' ? 'MANUAL' : 'SYSTEM', id: ctx.memberId ?? ctx.actor.id, name: ctx.userName ?? '' });
    for (const l of src) {
      await tx.execute(sql`insert into ${sql.identifier(t.lineTable)} (id, tenant_id, programme_id, position, created_by, updated_by, ${sql.identifier(t.fk)}, product_id, parent_line_id, description, quantity, unit_price,
        discount_pct, discount_amount, tax_category, line_subtotal, line_tax, line_total, taxes, is_bundle_parent)
        values (${idMap.get(String(l.id))}, ${ctx.tenantId}, ${(l.programme_id as string | null) ?? null}, ${l.position as number}, ${actor}::jsonb, ${actor}::jsonb, ${toId}, ${(l.product_id as string | null) ?? null},
        ${l.parent_line_id ? (idMap.get(String(l.parent_line_id)) ?? null) : null}, ${(l.description as string | null) ?? null}, ${String(l.quantity)}::numeric,
        ${l.unit_price ? JSON.stringify(l.unit_price) : null}::jsonb, ${String(l.discount_pct)}::numeric, ${l.discount_amount ? JSON.stringify(l.discount_amount) : null}::jsonb,
        ${(l.tax_category as string | null) ?? 'STANDARD'}, ${l.line_subtotal ? JSON.stringify(l.line_subtotal) : null}::jsonb, ${l.line_tax ? JSON.stringify(l.line_tax) : null}::jsonb,
        ${l.line_total ? JSON.stringify(l.line_total) : null}::jsonb, ${l.taxes ? JSON.stringify(l.taxes) : null}::jsonb, ${l.is_bundle_parent as boolean})`);
    }
    await this.recompute(tx, to, toId);
    return src.length;
  }

}
