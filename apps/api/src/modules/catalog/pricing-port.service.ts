import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { minorOf } from './money';
import type { PortInvoiceSummary, PortQuoteSummary, PricingPort } from './ports';
import { PricingService } from './pricing.service';

type M = { amountMinor?: string } | null;
type InvRow = { id: string; invoice_number: string | null; kind: string; status: string; currency: string; total: M; balance_due: M; due_date: string | null; issue_date: string | null; company_id: string | null; irn: string | null };
type QRow = { id: string; quote_number: string | null; status: string; currency: string; total: M; expiry_date: string | null; version: number; company_id: string | null; opportunity_id: string | null };

const inv = (r: InvRow): PortInvoiceSummary => ({
  id: r.id, number: r.invoice_number, kind: r.kind, status: r.status, currency: r.currency, totalMinor: minorOf(r.total).toString(), balanceDueMinor: minorOf(r.balance_due).toString(),
  dueDate: r.due_date, issueDate: r.issue_date, companyId: r.company_id, irn: r.irn,
});
const quo = (r: QRow): PortQuoteSummary => ({
  id: r.id, number: r.quote_number, status: r.status, currency: r.currency, totalMinor: minorOf(r.total).toString(), expiryDate: r.expiry_date, version: r.version, companyId: r.company_id, opportunityId: r.opportunity_id,
});

const INV_COLS = sql`id, invoice_number, kind, status, currency, total, balance_due, due_date::text, issue_date::text, company_id, irn`;
const Q_COLS = sql`id, quote_number, status, currency, total, expiry_date::text, version, company_id, opportunity_id`;

/** Binds PRICING_PORT. All reads run in the caller's tenant transaction, so RLS (tenant and programme) applies. */
@Injectable()
export class PricingPortService implements PricingPort {
  constructor(
    private readonly dbs: DbService,
    private readonly pricing: PricingService,
  ) {}

  async priceProduct(ctx: RequestContext, input: { productId: string; priceBookId?: string; currency?: string; quantity?: number }) {
    const p = await this.dbs.withTenantTx(ctx, (tx) => this.pricing.priceProduct(tx, input));
    return { productId: p.productId, currency: p.currency, unitPriceMinor: p.unitPriceMinor, scheduleDiscountMinor: p.scheduleDiscountMinor, source: p.source };
  }

  async quoteSummary(ctx: RequestContext, quoteId: string) {
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<QRow>(tx, sql`select ${Q_COLS} from quote where id = ${quoteId} and deleted_at is null`));
    return r ? quo(r) : null;
  }

  async invoiceSummary(ctx: RequestContext, invoiceId: string) {
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<InvRow>(tx, sql`select ${INV_COLS} from invoice where id = ${invoiceId} and deleted_at is null`));
    return r ? inv(r) : null;
  }

  async invoicesForCompany(ctx: RequestContext, companyId: string, opts: { openOnly?: boolean; limit?: number } = {}) {
    const r = await this.dbs.withTenantTx(ctx, (tx) => rows<InvRow>(tx, sql`select ${INV_COLS} from invoice where company_id = ${companyId} and deleted_at is null and status <> 'DRAFT'
      and (${!opts.openOnly} or status in ('ISSUED','PARTIALLY_PAID')) order by created_at desc limit ${Math.min(opts.limit ?? 50, 200)}`));
    return r.map(inv);
  }

  async quotesForCompany(ctx: RequestContext, companyId: string, opts: { limit?: number } = {}) {
    const r = await this.dbs.withTenantTx(ctx, (tx) => rows<QRow>(tx, sql`select ${Q_COLS} from quote where company_id = ${companyId} and deleted_at is null and status not in ('DRAFT','IN_REVIEW')
      order by created_at desc limit ${Math.min(opts.limit ?? 50, 200)}`));
    return r.map(quo);
  }
}
