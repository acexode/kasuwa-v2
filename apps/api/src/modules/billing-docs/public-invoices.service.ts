import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { notFound, unprocessable } from '../../core/http/problem';
import { systemContext } from '../../core/request-context/request-context';
import { PaymentsService } from '../payments/payments.service';
import { writeTimeline } from '../workflows/timeline';
import { BillingService } from './billing.service';
import { termsLabel } from './payment-terms';

const TOKEN = /^[A-Za-z0-9_-]{24,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const big = (v: string | null | undefined): bigint => (v && /^-?\d+$/.test(v) ? BigInt(v) : 0n);

type InvRow = {
  id: string; invoice_number: string | null; kind: string; status: string; currency: string; issue_date: string | null; due_date: string | null; notes: string | null; po_number: string | null;
  payment_terms: string | null; payment_terms_days: number | null; company_id: string | null; irn: string | null;
  subtotal: unknown; discount_total: unknown; tax_total: unknown; wht_total: unknown; total: unknown; amount_paid: unknown; balance_due: unknown;
};

/**
 * Customer-facing invoice page. No login: the 192-bit token in the URL is the credential. The tenant is found from the token with one
 * owner-role lookup that returns only a tenant id; everything else runs under that tenant's row-level security like any other request.
 */
@Injectable()
export class PublicInvoicesService {
  constructor(private readonly dbs: DbService, private readonly billing: BillingService, private readonly payments: PaymentsService) {}

  private async tenantOf(token: string): Promise<string> {
    if (!TOKEN.test(token)) throw notFound();
    const r = await this.dbs.withGlobalTx((tx) => row<{ id: string | null }>(tx, sql`select kasuwa_invoice_tenant_by_token(${token}) as id`));
    if (!r?.id) throw notFound();
    return r.id;
  }

  async view(token: string, q: { r?: string; v?: string }) {
    const tenantId = await this.tenantOf(token);
    const ctx = { ...systemContext(tenantId), userName: 'Customer (public link)' };
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const i = await row<InvRow>(tx, sql`select * from invoice where public_token = ${token} and deleted_at is null and status <> 'DRAFT'`);
      if (!i) throw notFound();
      const via = q.v === 'w' ? 'whatsapp' : q.v === 'e' ? 'email' : null;
      // A view is logged at most every five minutes, so refreshes do not inflate the count.
      const recent = await row<{ n: string }>(tx, sql`select count(*)::text as n from timeline_activity where target_object = 'invoice' and target_id = ${i.id} and name = 'invoice.viewed' and happened_at > now() - interval '5 minutes'`);
      if (!Number(recent?.n ?? 0)) await writeTimeline(tx, ctx, { name: 'invoice.viewed', targetObject: 'invoice', targetId: i.id, properties: { number: i.invoice_number, via } });
      if (q.r && UUID.test(q.r)) await tx.execute(sql`update invoice_reminder set opened_at = coalesce(opened_at, now()) where id = ${q.r} and invoice_id = ${i.id}`);
      const lines = await rows<Record<string, unknown>>(tx, sql`select description, quantity::text as quantity, unit_price as "unitPrice", discount_pct::text as "discountPct", line_total as "lineTotal" from invoice_line where invoice_id = ${i.id} and deleted_at is null order by position, created_at`);
      const company = i.company_id ? await row<{ name: string }>(tx, sql`select name from company where id = ${i.company_id}`) : undefined;
      const seller = await row<{ name: string; logo: string | null }>(this.dbs.ownerDb, sql`select name, settings->>'logoUrl' as logo from tenant where id = ${tenantId}`);
      const open = i.kind === 'INVOICE' && ['ISSUED', 'PARTIALLY_PAID'].includes(i.status) && big((i.balance_due as { amountMinor?: string } | null)?.amountMinor) > 0n;
      return {
        seller: seller?.name ?? '', sellerLogoUrl: seller?.logo ?? null, billTo: company?.name ?? null, number: i.invoice_number, kind: i.kind, status: i.status, currency: i.currency, issueDate: i.issue_date, dueDate: i.due_date,
        poNumber: i.po_number, paymentTerms: i.payment_terms, paymentTermsDays: i.payment_terms_days, paymentTermsLabel: termsLabel(i.payment_terms, i.payment_terms_days), notes: i.notes, irn: i.irn,
        subtotal: i.subtotal, discountTotal: i.discount_total, taxTotal: i.tax_total, whtTotal: i.wht_total, total: i.total, amountPaid: i.amount_paid, balanceDue: i.balance_due, lines, canPay: open,
      };
    });
  }

  async pdf(token: string) {
    const tenantId = await this.tenantOf(token);
    const ctx = systemContext(tenantId);
    const inv = await this.dbs.withTenantTx(ctx, (tx) => row<{ id: string }>(tx, sql`select id from invoice where public_token = ${token} and deleted_at is null`));
    if (!inv) throw notFound();
    return this.billing.pdf(ctx, inv.id);
  }

  /** The gateway link for the whole balance: an existing live one is reused, so a customer who taps Pay twice gets the same page. */
  async pay(token: string): Promise<{ url: string }> {
    const tenantId = await this.tenantOf(token);
    const ctx = { ...systemContext(tenantId), userName: 'Customer (public link)' };
    const inv = await this.dbs.withTenantTx(ctx, (tx) => row<{ id: string; status: string; kind: string; balance: { amountMinor?: string } | null }>(tx, sql`select id, status, kind, balance_due as balance from invoice where public_token = ${token} and deleted_at is null`));
    if (!inv || inv.kind !== 'INVOICE' || !['ISSUED', 'PARTIALLY_PAID'].includes(inv.status) || big(inv.balance?.amountMinor) <= 0n) throw unprocessable('This invoice has nothing left to pay');
    const live = await this.dbs.withTenantTx(ctx, (tx) => row<{ url: string | null }>(tx, sql`select url from payment_link where invoice_id = ${inv.id} and status = 'ACTIVE' and deleted_at is null and (expires_at is null or expires_at > now())
      and coalesce(amount->>'amountMinor', '0') = ${inv.balance!.amountMinor!} order by created_at desc limit 1`));
    if (live?.url) return { url: live.url };
    const made = await this.payments.createLink(ctx, { invoiceId: inv.id, expiresInHours: 72 });
    if (!made.url) throw unprocessable('Online payment is not available for this invoice');
    return { url: made.url };
  }
}
