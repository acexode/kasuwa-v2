import type { RequestContext } from '../../core/request-context/request-context';

/**
 * PRICING_PORT is owned by this module (W4-2); W4-8 (portals) and W4-10 consume it. It is exported by the commerce module, so
 * consumers inject it by token and need no knowledge of the catalogue tables. Amounts are minor-unit strings.
 */
export const PRICING_PORT = Symbol('PRICING_PORT');

export type PortProductPrice = {
  productId: string;
  currency: string;
  unitPriceMinor: string;
  scheduleDiscountMinor: string;
  source: 'PRICE_BOOK' | 'PARENT_PRICE_BOOK' | 'LIST_PRICE';
};

export type PortQuoteSummary = {
  id: string;
  number: string | null;
  status: string;
  currency: string;
  totalMinor: string;
  expiryDate: string | null;
  version: number;
  companyId: string | null;
  opportunityId: string | null;
};

export type PortInvoiceSummary = {
  id: string;
  number: string | null;
  kind: string;
  status: string;
  currency: string;
  totalMinor: string;
  balanceDueMinor: string;
  dueDate: string | null;
  issueDate: string | null;
  companyId: string | null;
  irn: string | null;
};

export type PricingPort = {
  priceProduct(ctx: RequestContext, input: { productId: string; priceBookId?: string; currency?: string; quantity?: number }): Promise<PortProductPrice>;
  quoteSummary(ctx: RequestContext, quoteId: string): Promise<PortQuoteSummary | null>;
  invoiceSummary(ctx: RequestContext, invoiceId: string): Promise<PortInvoiceSummary | null>;
  /** Invoices of an account, newest first (used by portals). Drafts are never returned. */
  invoicesForCompany(ctx: RequestContext, companyId: string, opts?: { openOnly?: boolean; limit?: number }): Promise<PortInvoiceSummary[]>;
  quotesForCompany(ctx: RequestContext, companyId: string, opts?: { limit?: number }): Promise<PortQuoteSummary[]>;
};
