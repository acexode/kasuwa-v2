export type InvoiceDisplay = 'DRAFT' | 'UNPAID' | 'OVERDUE' | 'PARTLY_PAID' | 'PAID' | 'VOID';

export type InvoiceRow = {
  id: string; number: string | null; status: string; display: InvoiceDisplay; currency: string; issueDate: string | null; dueDate: string | null; daysToDue: number | null;
  totalMinor: string; balanceMinor: string; paidPct: number; customer: string | null; customerId: string | null; contact: string | null; owner: string | null;
  latest: { kind: 'notSent' | 'sent' | 'reminded' | 'paid' | 'part'; at: string | null; method?: string };
};

export type InvoiceOverview = {
  currency: string;
  tabs: { all: number; drafts: number; unpaid: number; overdue: number; paid: number };
  stats: {
    outstanding: { amountMinor: string; count: number };
    overdue: { amountMinor: string; count: number; topCustomer: string | null };
    collected: { amountMinor: string; count: number; avgDays: number | null };
    drafts: { amountMinor: string; count: number };
  };
  ageing: Record<'CURRENT' | 'D1_30' | 'D31_60' | 'D61_90' | 'D90_PLUS', string>;
  footer: { sentCount: number; totalMinor: string; balanceMinor: string };
  rows: InvoiceRow[];
};

export type InvoiceEvent = { name: string; at: string; actor: string | null; properties: Record<string, unknown> };

export type ReminderKind = { kind: 'before' | 'on' | 'late'; days: number };
export type ReminderState = 'read' | 'opened' | 'delivered' | 'sent' | 'failed';
export type ReminderItem = { at: string; by: string | null; channel: string; auto: boolean; state?: ReminderState; error?: string | null } & Partial<ReminderKind>;

export type InvoiceDetailData = {
  company: { id: string; name: string | null } | null;
  contact: { id: string; name: string | null; email: string | null } | null;
  quote: { id: string; number: string | null; version: number } | null;
  deal: { id: string; name: string | null } | null;
  owner: string | null; createdAt: string; netDays: number | null; payBy: string[];
  reminders: ReminderItem[];
  publicPath: string | null;
  poNumber: string | null;
  paymentTerms: { code: string; days: number | null } | null;
  views: { count: number; first: string | null; last: string | null; lastVia: string | null };
  sentVia: string[];
  autoReminders: { enabled: boolean; workspaceEnabled: boolean; next: ({ stepId: string; channel: string; at: string } & ReminderKind) | null };
  issuedAt: string | null; issuedBy: string | null;
  payments: { id: string; amountMinor: string; method: string; at: string }[];
  events: InvoiceEvent[];
};

/** "card", "bank_transfer", "paystack" → Card / Transfer / Paystack. */
export function methodKind(method: string | null | undefined): 'card' | 'transfer' | 'ussd' | 'cash' | 'other' {
  const m = (method ?? '').toLowerCase();
  return m.includes('card') ? 'card' : m.includes('transfer') || m.includes('bank') ? 'transfer' : m.includes('ussd') ? 'ussd' : m.includes('cash') || m.includes('cheque') ? 'cash' : 'other';
}
