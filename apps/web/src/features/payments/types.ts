export type Reason = { code: 'numberInNarration' | 'rememberedName' | 'sameName' | 'similarName' | 'exactAmount' | 'partPayment' | 'overpayment'; pct?: number };

export type PayRow = {
  id: string; payer: string; method: string | null; provider: string; reference: string | null; narration: string | null;
  amountMinor: string; currency: string; status: string; paidAt: string; invoice: { id: string; number: string | null } | null;
  suggestion?: { invoiceId: string; number: string | null; customer: string | null; balanceMinor: string; score: number; reasons: Reason[] } | null;
};

export type Settlement = { bankName: string; accountLast4: string; payoutTime: string; payoutDays: 'DAILY' | 'WEEKDAYS' };
/** Today's money in minor units; `arrivesAt` is null until a settlement account is set. `feesUnknown` flags payments whose fee neither the provider nor the terms could give. */
export type Payout = { grossMinor: string; refundsMinor: string; feesMinor: string; netMinor: string; feesUnknown: boolean; arrivesAt: string | null; timeZone: string | null };

export type Overview = {
  currency: string;
  summary: {
    receivedToday: { amountMinor: string; count: number; yesterdayMinor: string };
    matchedToday: { amountMinor: string; count: number; invoices: number };
    needsMatching: { amountMinor: string; count: number; oldestAt: string | null };
    refundsMonth: { amountMinor: string; count: number };
  };
  tabs: { needs: number; today: number; month: number; refunds: number; failed: number };
  providers: { provider: string; connected: boolean }[];
  settlement: Settlement | null;
  payout: Payout;
  needsMatching: PayRow[];
  matchedToday: PayRow[];
};

export type Suggestion = { invoiceId: string; number: string | null; customer: string | null; dueDate: string | null; balanceMinor: string; currency: string; score: number; reasons: Reason[] };
export type Suggestions = { payment: PayRow; invoices: Suggestion[]; position: { index: number; total: number } };
