export type QuoteDisplay = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'SENT' | 'VIEWED' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';

export type QuoteRow = {
  id: string; number: string | null; version: number; name: string; status: QuoteDisplay; rawStatus: string; currency: string; totalMinor: string;
  customer: string | null; customerId: string | null; contact: string | null; owner: string | null; expiryDate: string | null; daysLeft: number | null;
  sentAt: string | null; respondedAt: string | null; views: { n: number; last: string } | null; invoice: { id: string; number: string | null } | null; hasOrder: boolean;
};

export type QuoteOverview = {
  currency: string;
  tabs: { all: number; drafts: number; needsApproval: number; ready: number; withCustomers: number; accepted: number; closed: number };
  stats: {
    drafts: { amountMinor: string; count: number };
    ready: { amountMinor: string; count: number; approvedByManager: number };
    withCustomers: { amountMinor: string; count: number; opened: number };
    accepted: { amountMinor: string; count: number; notInvoiced: number };
  };
  footer: { count: number; totalMinor: string };
  rows: QuoteRow[];
};

export type QuoteEvent = { name: string; at: string; actor: string | null; properties: Record<string, unknown> };

export type QuoteDetailData = {
  company: { id: string; name: string | null } | null;
  contact: { id: string; name: string | null; email: string | null; title: string | null } | null;
  deal: { id: string; name: string | null } | null;
  poNumber: string | null;
  paymentTerms: { code: string; days: number | null } | null;
  priceBook: string | null; preparedBy: string | null; approvedByManager: boolean; maxDiscountPct: number;
  sent: { at: string; by: string | null } | null; approvedAt: string | null;
  views: { count: number; first: string | null; last: string | null };
  response: { at: string; note: string | null } | null;
  order: { id: string; number: string | null } | null;
  invoice: { id: string; number: string | null; status: string; totalMinor: string } | null;
  events: QuoteEvent[];
};
