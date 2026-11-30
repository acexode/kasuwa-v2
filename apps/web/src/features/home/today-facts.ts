import type { Conversation } from '@/features/inbox/api';
import type { Snapshot } from '@/features/wallboards/use-wallboard';
import type { Money } from '@/lib/contracts';
import { compactMoney, endOfWeek, sumMoney, sumMoneyIn, type DealRow, type Fact, type NeedItem, type TodayLayout } from './today-model';

export type PaymentRow = { id: string; status?: string; amount?: Money | null; paidAt?: string | null };

export type FactInput = {
  layout: TodayLayout;
  needs: NeedItem[];
  deals: DealRow[];
  payments: PaymentRow[];
  conversations: Conversation[];
  floor: Snapshot | null;
  now: Date;
  tenant: string;
  locale: string;
  /** Show money in this currency, converted with these rates (from the Home currency switch). Omitted: each deal as stored. */
  display?: { currency: string; rates: Record<string, number> };
};

export const pendingPayments = (p: PaymentRow[]) => p.filter((x) => x.status === 'PENDING');

/** Deals still open that close between now and the end of the week (a close date that already passed is a breach, not "this week"). */
export function closingThisWeek(deals: DealRow[], now: Date): DealRow[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = endOfWeek(now);
  return deals.filter((d) => d.stage !== 'WON' && d.stage !== 'LOST' && d.closeDate && new Date(d.closeDate).getTime() >= start && new Date(d.closeDate).getTime() < end);
}

/** Candidate facts for the headline; `pickHeadline` chooses which lead. Ranks follow the headline spec. */
export function buildFacts(i: FactInput): Fact[] {
  const out: Fact[] = [];
  const breach = i.needs.filter((n) => n.tone === 'breach').length;
  const risk = i.needs.filter((n) => n.tone === 'risk').length;
  const base = `/${i.tenant}`;
  if (breach) out.push({ rank: 1, kind: 'breach', key: 'breach', values: { count: breach }, href: '#needs' });
  if (risk) out.push({ rank: 2, kind: 'risk', key: 'risk', values: { count: risk }, href: '#needs' });

  if (i.layout === 'sales' || i.layout === 'manager' || i.layout === 'shift') {
    const closing = closingThisWeek(i.deals, i.now);
    const total = i.display ? sumMoneyIn(closing, i.display.currency, i.display.rates) : sumMoney(closing);
    if (closing.length && total) out.push({ rank: 3, kind: 'money', key: 'closing', values: { count: closing.length, amount: compactMoney(total.amountMinor, total.currencyCode, i.locale) }, href: `${base}/objects/opportunity` });
    const quiet = i.deals.filter((d) => d.isRotting && d.stage !== 'WON' && d.stage !== 'LOST').length;
    if (quiet) out.push({ rank: 4, kind: 'unusual', key: 'quiet', values: { count: quiet }, href: `${base}/objects/opportunity` });
  }

  const unread = i.conversations.filter((c) => c.status === 'OPEN' && c.unreadCount > 0).length;
  if (unread && i.layout !== 'floor') out.push({ rank: i.layout === 'shop' ? 2 : 3, kind: 'queue', key: 'messaged', values: { count: unread }, href: `${base}/inbox` });

  if (i.layout === 'shop') {
    const pending = pendingPayments(i.payments);
    const total = sumMoney(pending);
    if (pending.length && total) out.push({ rank: 3, kind: 'money', key: 'unpaid', values: { amount: compactMoney(total.amountMinor, total.currencyCode, i.locale), count: pending.length }, href: `${base}/payments` });
  }

  if (i.layout === 'floor' && i.floor) {
    const f = i.floor;
    if (f.slaPercent !== null && f.slaPercent < 80) out.push({ rank: 2, kind: 'queue', key: 'slaLow', values: { pct: Math.round(f.slaPercent) }, href: `${base}/wallboards` });
    if (f.callsWaiting > 0) out.push({ rank: 4, kind: 'unusual', key: 'waiting', values: { count: f.callsWaiting }, href: `${base}/wallboards` });
  }
  return out;
}
