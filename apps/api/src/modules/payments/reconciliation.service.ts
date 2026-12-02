import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { uuidv7 } from '@kasuwa/shared';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { BillingService } from '../billing-docs/billing.service';
import { CommerceSettingsService } from '../catalog/commerce-settings.service';
import { money } from '../catalog/money';
import { netPayout, nextPayoutAt } from './payout.logic';
import { SettlementService } from './settlement.service';
import { matchingRulesIn } from './matching-rules';
import { rankInvoices, SUGGESTION_FLOOR, type MatchInvoice, type MatchPayment, type MatchReason } from './match-suggestions';

type PayRow = {
  id: string; payerName: string | null; payerEmail: string | null; method: string | null; provider: string; reference: string | null; narration: string | null;
  amountMinor: string; currency: string; status: string; paidAt: string; invoiceId: string | null; invoiceNumber: string | null; customer: string | null;
};
type OpenInvoice = MatchInvoice & { companyId: string | null; dueDate: string | null };
export type Suggestion = { invoiceId: string; number: string | null; customer: string | null; dueDate: string | null; balanceMinor: string; currency: string; score: number; reasons: MatchReason[] };
export type PaymentTab = 'today' | 'month' | 'refunds' | 'failed';
const PROVIDERS = ['paystack', 'flutterwave'] as const;

const SELECT = sql`select p.id, p.payer_name as "payerName", p.payer_email as "payerEmail", p.method, p.provider, p.reference, p.narration,
    coalesce(p.amount->>'amountMinor', '0') as "amountMinor", coalesce(p.amount->>'currencyCode', 'NGN') as currency, p.status,
    coalesce(p.paid_at, p.created_at) as "paidAt", p.invoice_id as "invoiceId", i.invoice_number as "invoiceNumber", c.name as customer
  from payment p left join invoice i on i.id = p.invoice_id left join company c on c.id = i.company_id`;
const WHEN = sql`coalesce(p.paid_at, p.created_at)`;

const aliasKey = (name: string): string => name.trim().toLowerCase();

/** Reconciliation view of payments: totals, what needs a match (with a suggested invoice), and matching itself. */
@Injectable()
export class ReconciliationService {
  constructor(private readonly dbs: DbService, private readonly billing: BillingService, private readonly settings: CommerceSettingsService, private readonly settlement: SettlementService) {}

  private t<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.dbs.withTenantTx(ctx, fn);
  }

  private shape(r: PayRow) {
    return {
      id: r.id, payer: (r.invoiceId ? r.customer : null) ?? r.payerName ?? r.payerEmail ?? r.customer ?? r.reference ?? '', method: r.method, provider: r.provider, reference: r.reference, narration: r.narration,
      amountMinor: r.amountMinor, currency: r.currency, status: r.status, paidAt: new Date(r.paidAt).toISOString(),
      invoice: r.invoiceId ? { id: r.invoiceId, number: r.invoiceNumber } : null,
    };
  }

  private asMatch(p: PayRow): MatchPayment {
    return { amountMinor: BigInt(p.amountMinor), payerName: p.payerName ?? p.payerEmail, narration: p.narration, reference: p.reference };
  }

  private async openInvoices(tx: Tx, currency: string, q?: string): Promise<OpenInvoice[]> {
    const text = q ? `%${q.replace(/[%_\\]/g, '')}%` : null;
    const digits = q && /^[\d.,\s]+$/.test(q) ? `%${q.replace(/\D/g, '')}%` : null;
    const found = await rows<{ id: string; number: string | null; customer: string | null; companyId: string | null; dueDate: string | null; balance: string }>(tx, sql`
      select i.id, i.invoice_number as number, c.name as customer, i.company_id as "companyId", i.due_date::text as "dueDate", coalesce(i.balance_due->>'amountMinor', '0') as balance
      from invoice i left join company c on c.id = i.company_id
      where i.deleted_at is null and i.kind = 'INVOICE' and i.status in ('ISSUED', 'PARTIALLY_PAID') and i.currency = ${currency}
        and coalesce((i.balance_due->>'amountMinor')::bigint, 0) > 0
        and (${text}::text is null or i.invoice_number ilike ${text} or c.name ilike ${text} or (${digits}::text is not null and (i.balance_due->>'amountMinor') like ${digits}))
      order by i.due_date nulls last, i.created_at limit 300`);
    return found.map((f) => ({ id: f.id, number: f.number, customer: f.customer, balanceMinor: BigInt(f.balance), rememberedCompany: false, companyId: f.companyId, dueDate: f.dueDate }));
  }

  /** Open invoices ranked for one payment. `q` searches by number, customer or amount; without it only invoices that look related are listed. */
  async suggestions(ctx: RequestContext, paymentId: string, q?: string) {
    return this.t(ctx, async (tx) => {
      const p = await row<PayRow>(tx, sql`${SELECT} where p.id = ${paymentId} and p.deleted_at is null`);
      if (!p) throw notFound('Payment not found');
      const search = q?.trim() || undefined;
      const open = await this.openInvoices(tx, p.currency, search);
      const remembered = p.payerName ? await rows<{ companyId: string }>(tx, sql`select company_id as "companyId" from payment_payer_alias where alias = ${aliasKey(p.payerName)}`) : [];
      for (const inv of open) inv.rememberedCompany = remembered.some((a) => a.companyId === inv.companyId);
      const rules = await matchingRulesIn(tx);
      const ranked = rankInvoices(this.asMatch(p), open, { byReference: rules.matchByReference });
      // With suggestions off, only an invoice the person searches for is listed.
      const shown = (search ? ranked : rules.suggestMatches ? ranked.filter((r) => r.score >= SUGGESTION_FLOOR) : []).slice(0, 12);
      const waiting = await rows<{ id: string }>(tx, sql`select p.id from payment p where p.deleted_at is null and p.invoice_id is null and p.status = 'SUCCEEDED' order by ${WHEN}, p.id`);
      const invoices: Suggestion[] = shown.map((r) => ({ invoiceId: r.inv.id, number: r.inv.number, customer: r.inv.customer, dueDate: (r.inv as OpenInvoice).dueDate, balanceMinor: r.inv.balanceMinor.toString(), currency: p.currency, score: r.score, reasons: r.reasons }));
      return { payment: this.shape(p), invoices, position: { index: Math.max(0, waiting.findIndex((w) => w.id === paymentId)), total: waiting.length } };
    });
  }

  async overview(ctx: RequestContext) {
    const cfg = await this.t(ctx, (tx) => this.settings.get(tx));
    const currency = cfg.defaultCurrency;
    return this.t(ctx, async (tx) => {
      const agg = (cond: ReturnType<typeof sql>) => row<{ n: string; s: string; invoices: string; oldest: string | null }>(tx, sql`select count(*)::text as n, coalesce(sum((p.amount->>'amountMinor')::bigint), 0)::text as s,
        count(distinct p.invoice_id)::text as invoices, min(${WHEN})::text as oldest from payment p where p.deleted_at is null and p.amount->>'currencyCode' = ${currency} and ${cond}`).then((r) => r!);
      const today = await agg(sql`p.status = 'SUCCEEDED' and ${WHEN} >= date_trunc('day', now())`);
      const yesterday = await agg(sql`p.status = 'SUCCEEDED' and ${WHEN} >= date_trunc('day', now()) - interval '1 day' and ${WHEN} < date_trunc('day', now())`);
      const matched = await agg(sql`p.status = 'SUCCEEDED' and p.invoice_id is not null and ${WHEN} >= date_trunc('day', now())`);
      const needs = await agg(sql`p.status = 'SUCCEEDED' and p.invoice_id is null`);
      const refunds = await agg(sql`p.status = 'REFUNDED' and ${WHEN} >= date_trunc('month', now())`);
      const month = await agg(sql`p.status = 'SUCCEEDED' and ${WHEN} >= date_trunc('month', now())`);
      const failed = await agg(sql`p.status = 'FAILED'`);
      const todayAll = await agg(sql`${WHEN} >= date_trunc('day', now())`);
      const feeRow = await row<{ fees: string; refunds: string; unknown: string }>(tx, sql`select coalesce(sum(p.fee_minor), 0)::text as fees,
          coalesce(sum(case when p.status = 'REFUNDED' then (p.amount->>'amountMinor')::bigint end), 0)::text as refunds,
          count(*) filter (where p.status = 'SUCCEEDED' and p.fee_minor is null and p.provider not in ('manual'))::text as unknown
        from payment p where p.deleted_at is null and p.status in ('SUCCEEDED', 'REFUNDED') and p.amount->>'currencyCode' = ${currency} and ${WHEN} >= date_trunc('day', now())`);
      const bank = await this.settlement.getIn(tx);
      const needing = await rows<PayRow>(tx, sql`${SELECT} where p.deleted_at is null and p.status = 'SUCCEEDED' and p.invoice_id is null order by ${WHEN} desc limit 50`);
      const matchedRows = await rows<PayRow>(tx, sql`${SELECT} where p.deleted_at is null and p.status = 'SUCCEEDED' and p.invoice_id is not null and ${WHEN} >= date_trunc('day', now()) order by ${WHEN} desc limit 8`);
      const configured = await rows<{ provider: string; connected: boolean }>(tx, sql`select provider, (secret_enc is not null and is_active) as connected from payment_provider_config`);
      const aliases = await rows<{ alias: string; companyId: string }>(tx, sql`select alias, company_id as "companyId" from payment_payer_alias`);
      const open = await this.openInvoices(tx, currency);
      const rules = await matchingRulesIn(tx);
      const withSuggestion = needing.map((p) => {
        const candidates = p.currency !== currency ? [] : open.map((o) => ({ ...o, rememberedCompany: !!p.payerName && aliases.some((a) => a.alias === aliasKey(p.payerName!) && a.companyId === o.companyId) }));
        const best = rules.suggestMatches ? rankInvoices(this.asMatch(p), candidates, { byReference: rules.matchByReference })[0] : undefined;
        const suggestion = best && best.score >= SUGGESTION_FLOOR
          ? { invoiceId: best.inv.id, number: best.inv.number, customer: best.inv.customer, balanceMinor: best.inv.balanceMinor.toString(), score: best.score, reasons: best.reasons }
          : null;
        return { ...this.shape(p), suggestion };
      });
      const n = (r: { n: string }) => Number(r.n);
      return {
        currency,
        summary: {
          receivedToday: { amountMinor: today.s, count: n(today), yesterdayMinor: yesterday.s },
          matchedToday: { amountMinor: matched.s, count: n(matched), invoices: Number(matched.invoices) },
          needsMatching: { amountMinor: needs.s, count: n(needs), oldestAt: needs.oldest ? new Date(needs.oldest).toISOString() : null },
          refundsMonth: { amountMinor: refunds.s, count: n(refunds) },
        },
        tabs: { needs: n(needs), today: n(todayAll), month: n(month), refunds: n(refunds), failed: n(failed) },
        settlement: bank ? { bankName: bank.bankName, accountLast4: bank.accountLast4, payoutTime: bank.payoutTime, payoutDays: bank.payoutDays } : null,
        payout: this.payout(today.s, feeRow!, bank),
        providers: PROVIDERS.map((provider) => ({ provider, connected: configured.some((c) => c.provider === provider && c.connected) })),
        needsMatching: withSuggestion,
        matchedToday: matchedRows.map((p) => this.shape(p)),
      };
    });
  }

  /** Next payout: money received today, less refunds and every provider fee, arriving when the settlement schedule next fires. Null until a settlement account is set. */
  private payout(grossToday: string, m: { fees: string; refunds: string; unknown: string }, bank: Awaited<ReturnType<SettlementService['getIn']>>) {
    const figures = { grossMinor: BigInt(grossToday), refundsMinor: BigInt(m.refunds), feesMinor: BigInt(m.fees) };
    return {
      grossMinor: figures.grossMinor.toString(), refundsMinor: figures.refundsMinor.toString(), feesMinor: figures.feesMinor.toString(), netMinor: netPayout(figures).toString(),
      feesUnknown: Number(m.unknown) > 0,
      arrivesAt: bank ? nextPayoutAt(new Date(), { time: bank.payoutTime, days: bank.payoutDays, timeZone: bank.timeZone }).toISOString() : null,
      timeZone: bank?.timeZone ?? null,
    };
  }

  async list(ctx: RequestContext, tab: PaymentTab) {
    const cond = { today: sql`${WHEN} >= date_trunc('day', now())`, month: sql`${WHEN} >= date_trunc('month', now())`, refunds: sql`p.status = 'REFUNDED'`, failed: sql`p.status = 'FAILED'` }[tab];
    return this.t(ctx, async (tx) => (await rows<PayRow>(tx, sql`${SELECT} where p.deleted_at is null and ${cond} order by ${WHEN} desc limit 300`)).map((p) => this.shape(p)));
  }

  async match(ctx: RequestContext, paymentId: string, input: { invoiceId: string; sendReceipt: boolean; rememberPayer: boolean }) {
    return this.t(ctx, async (tx) => {
      const p = await row<{ payerName: string | null; amountMinor: string; currency: string }>(tx, sql`select payer_name as "payerName", coalesce(amount->>'amountMinor', '0') as "amountMinor", coalesce(amount->>'currencyCode', 'NGN') as currency from payment where id = ${paymentId} and deleted_at is null`);
      if (!p) throw notFound('Payment not found');
      const r = await this.billing.attachPayment(tx, ctx, paymentId, input.invoiceId);
      const rules = await matchingRulesIn(tx);
      if (input.rememberPayer && p.payerName && r.companyId) {
        await tx.execute(sql`insert into payment_payer_alias (tenant_id, alias, company_id) values (${ctx.tenantId}, ${aliasKey(p.payerName)}, ${r.companyId})
          on conflict (tenant_id, alias) do update set company_id = excluded.company_id`);
      }
      return { invoiceStatus: r.invoiceStatus, number: r.number, receiptRequested: input.sendReceipt && rules.sendReceipts };
    });
  }

  /** Records money that arrived outside a gateway (a bank transfer) so it can be matched. */
  async record(ctx: RequestContext, input: { amountMinor: string; currency?: string; payerName: string; method: string; reference?: string; narration?: string; paidAt?: string }) {
    const currency = input.currency ?? (await this.t(ctx, (tx) => this.settings.get(tx))).defaultCurrency;
    if (BigInt(input.amountMinor) <= 0n) throw badRequest('Amount must be positive');
    const id = uuidv7();
    const actor = JSON.stringify({ source: 'MANUAL', id: ctx.actor.id, name: ctx.userName ?? '' });
    return this.t(ctx, async (tx) => {
      await tx.execute(sql`insert into payment (id, tenant_id, created_by, updated_by, amount, provider, reference, status, method, paid_at, payer_name, narration)
        values (${id}, ${ctx.tenantId}, ${actor}::jsonb, ${actor}::jsonb, ${JSON.stringify(money(BigInt(input.amountMinor), currency))}::jsonb, 'manual', ${input.reference ?? `manual-${id}`}, 'SUCCEEDED',
          ${input.method}, ${input.paidAt ?? new Date().toISOString()}::timestamptz, ${input.payerName}, ${input.narration ?? null})`);
      return { id };
    });
  }
}
