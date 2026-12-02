import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { conflict, notFound, unauthorized, unprocessable } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { FlutterwaveProvider, LogPaymentProvider, PaystackProvider, fetchHttpClient, type HttpClient, type PaymentProvider } from '../payments/provider';
import { UsageService } from '../usage/usage.service';

export const PLATFORM_HTTP = Symbol('PLATFORM_HTTP');

export type PlanRow = { id: string; name: string; description: string; priceMinor: string; currency: string; seats: number; monthlyCredits: number };
export type InvoiceRow = {
  id: string; number: string; kind: 'subscription' | 'topup'; description: string; planId: string | null; credits: number | null;
  amountMinor: string; currency: string; status: 'open' | 'paid' | 'void'; checkoutUrl: string | null; issuedAt: string; paidAt: string | null;
};
type DbInvoice = { id: string; tenant_id: string; number: string; kind: 'subscription' | 'topup'; description: string; plan_id: string | null; credits: string | null; amount_minor: string; currency: string; status: 'open' | 'paid' | 'void'; provider: string; reference: string; checkout_url: string | null; issued_at: string; paid_at: string | null };

const toInvoice = (r: DbInvoice): InvoiceRow => ({
  id: r.id, number: r.number, kind: r.kind, description: r.description, planId: r.plan_id, credits: r.credits === null ? null : Number(r.credits),
  amountMinor: r.amount_minor, currency: r.currency, status: r.status, checkoutUrl: r.status === 'open' ? r.checkout_url : null, issuedAt: r.issued_at, paidAt: r.paid_at,
});

export const MIN_TOPUP_CREDITS = 100;
const MAX_TOPUP_CREDITS = 10_000_000;

/** Platform-side gateway settings come from the environment: this is Kasuwa charging a workspace, not the workspace charging its customers. */
export function platformGateway(env: NodeJS.ProcessEnv = process.env): { provider: string; secret: string } {
  const provider = env.PLATFORM_PAYMENT_PROVIDER ?? (env.NODE_ENV === 'production' ? '' : 'log');
  return { provider, secret: env.PLATFORM_PAYMENT_SECRET ?? (provider === 'log' ? 'dev-platform-billing-secret' : '') };
}

@Injectable()
export class SubscriptionService {
  private readonly providers: PaymentProvider[] = [new PaystackProvider(), new FlutterwaveProvider(), new LogPaymentProvider()];

  constructor(
    private readonly db: DbService,
    private readonly usage: UsageService,
    @Optional() @Inject(PLATFORM_HTTP) private readonly httpOverride?: HttpClient,
  ) {}

  private get http(): HttpClient {
    return this.httpOverride ?? fetchHttpClient;
  }

  async plans(): Promise<PlanRow[]> {
    const r = await this.db.withGlobalTx((tx) => rows<{ id: string; name: string; description: string; price_minor: string; currency: string; seats: number; monthly_credits: number }>(tx,
      sql`select id, name, description, price_minor::text, currency, seats, monthly_credits from billing_plan where is_active order by position`));
    return r.map((p) => ({ id: p.id, name: p.name, description: p.description, priceMinor: p.price_minor, currency: p.currency, seats: p.seats, monthlyCredits: p.monthly_credits }));
  }

  /** The workspace's plan; a workspace that never chose one is on Free. */
  async subscription(ctx: RequestContext) {
    const [plans, sub] = await Promise.all([
      this.plans(),
      this.db.withTenantTx(ctx, (tx) => row<{ plan_id: string; status: string; period_start: string; period_end: string | null }>(tx, sql`select plan_id, status, period_start, period_end from workspace_subscription`)),
    ]);
    let planId = sub?.plan_id ?? 'free';
    // A paid period that ran out (no renewal payment arrived) falls back to Free.
    const lapsed = !!sub?.period_end && new Date(sub.period_end) < new Date() && planId !== 'free';
    if (lapsed) planId = 'free';
    const plan = plans.find((p) => p.id === planId) ?? plans[0]!;
    return { plan, status: lapsed ? 'lapsed' : (sub?.status ?? 'active'), periodStart: sub?.period_start ?? null, periodEnd: lapsed ? sub!.period_end : (sub?.period_end ?? null) };
  }

  async invoices(ctx: RequestContext): Promise<InvoiceRow[]> {
    const r = await this.db.withTenantTx(ctx, (tx) => rows<DbInvoice>(tx, sql`select * from billing_invoice order by issued_at desc limit 100`));
    return r.map(toInvoice);
  }

  /** Moves to a plan. Free is immediate; a paid plan returns an invoice and a checkout link and switches when the payment arrives. */
  async changePlan(ctx: RequestContext, planId: string, returnUrl?: string): Promise<{ switched: boolean; invoice: InvoiceRow | null }> {
    const plans = await this.plans();
    const target = plans.find((p) => p.id === planId);
    if (!target) throw notFound('Plan');
    const cur = await this.subscription(ctx);
    const price = BigInt(target.priceMinor);
    if (price === 0n) {
      if (cur.plan.id === 'free') throw conflict('The workspace is already on the Free plan');
      await this.assertSeatsFit(ctx, target.seats);
      await this.db.withTenantTx(ctx, (tx) => this.activate(tx, ctx.tenantId, target, null));
      await this.setSeatLimit(ctx.tenantId, target.seats);
      return { switched: true, invoice: null };
    }
    if (cur.plan.id !== target.id) await this.assertSeatsFit(ctx, target.seats);
    const invoice = await this.issue(ctx, {
      kind: 'subscription', planId: target.id, credits: null, amountMinor: price, currency: target.currency,
      description: cur.plan.id === target.id ? `${target.name} plan renewal` : `${target.name} plan`, returnUrl,
    });
    return { switched: false, invoice };
  }

  /** Credit top-up: priced from the workspace's credit price; credits are granted when the card payment succeeds. */
  async topUp(ctx: RequestContext, credits: number, returnUrl?: string): Promise<InvoiceRow> {
    if (!Number.isInteger(credits) || credits < MIN_TOPUP_CREDITS || credits > MAX_TOPUP_CREDITS) throw unprocessable(`Top up between ${MIN_TOPUP_CREDITS} and ${MAX_TOPUP_CREDITS} credits`);
    const price = await this.usage.priceMinor(ctx.tenantId, credits);
    return this.issue(ctx, { kind: 'topup', planId: null, credits, amountMinor: BigInt(price.amountMinor), currency: price.currency, description: `${credits.toLocaleString('en')} credits`, returnUrl });
  }

  private async assertSeatsFit(ctx: RequestContext, seats: number): Promise<void> {
    const n = await this.db.withTenantTx(ctx, (tx) => row<{ n: number }>(tx, sql`select count(*)::int as n from tenant_member where status in ('active', 'invited')`));
    if ((n?.n ?? 0) > seats) throw unprocessable(`This plan has ${seats} seats and the workspace has ${n!.n} members and open invitations. Remove some first.`);
  }

  private async issue(ctx: RequestContext, i: { kind: 'subscription' | 'topup'; planId: string | null; credits: number | null; amountMinor: bigint; currency: string; description: string; returnUrl?: string }): Promise<InvoiceRow> {
    const gw = platformGateway();
    const provider = this.providers.find((p) => p.name === gw.provider);
    if (!provider || !gw.secret) throw unprocessable('Online payment is not set up for this installation');
    const reference = `kbi_${randomBytes(12).toString('hex')}`;
    const email = (await this.db.withGlobalTx((tx) => row<{ email: string }>(tx, sql`select email from "user" where id = ${ctx.userId}`)))?.email ?? null;
    const init = await provider.initialize({ reference, amountMinor: i.amountMinor, currency: i.currency, email, callbackUrl: i.returnUrl, description: i.description, secret: gw.secret }, this.http);
    const inv = await this.db.withTenantTx(ctx, async (tx) => {
      const n = await row<{ n: number }>(tx, sql`select count(*)::int as n from billing_invoice`);
      const number = `KSW-${new Date().getUTCFullYear()}-${String((n?.n ?? 0) + 1).padStart(5, '0')}`;
      return (await row<DbInvoice>(tx, sql`insert into billing_invoice (tenant_id, number, kind, description, plan_id, credits, amount_minor, currency, provider, reference, checkout_url, created_by)
        values (${ctx.tenantId}, ${number}, ${i.kind}, ${i.description}, ${i.planId}, ${i.credits}, ${i.amountMinor.toString()}::bigint, ${i.currency}, ${gw.provider}, ${reference}, ${init.url}, ${ctx.userId}) returning *`))!;
    });
    return toInvoice(inv);
  }

  /**
   * Gateway webhook: verified against the platform secret, matched to an invoice by reference, and applied once.
   * Wrong amount or currency never applies; the invoice stays open.
   */
  async handleWebhook(providerName: string, rawBody: string, headers: Record<string, string | undefined>, body: Record<string, unknown>): Promise<{ outcome: 'applied' | 'duplicate' | 'ignored' | 'unknown_reference' | 'rejected' }> {
    const gw = platformGateway();
    const provider = this.providers.find((p) => p.name === providerName);
    if (!provider || providerName !== gw.provider || !gw.secret || !provider.verifySignature(rawBody, headers, gw.secret)) throw unauthorized('Invalid webhook signature');
    const ev = provider.parseWebhook(body);
    if (ev.kind !== 'payment.succeeded' || !ev.reference) return { outcome: 'ignored' };
    return this.settle(ev.reference, ev.amountMinor, ev.currency);
  }

  /** Development only: completes an open invoice through the log driver, so the flow can be tried without a gateway. */
  async simulatePayment(ctx: RequestContext, invoiceId: string): Promise<{ outcome: string }> {
    if (process.env.NODE_ENV === 'production' || platformGateway().provider !== 'log') throw notFound();
    const inv = await this.db.withTenantTx(ctx, (tx) => row<DbInvoice>(tx, sql`select * from billing_invoice where id = ${invoiceId}`));
    if (!inv) throw notFound('Invoice');
    return this.settle(inv.reference, BigInt(inv.amount_minor), inv.currency);
  }

  private async settle(reference: string, amountMinor: bigint | null, currency: string | null) {
    const found = await this.db.withGlobalTx((g) => row<{ id: string; tenant_id: string }>(g, sql`select * from kasuwa_billing_invoice_lookup(${reference})`));
    if (!found) return { outcome: 'unknown_reference' as const };
    const ctx = systemContext(found.tenant_id);
    return this.db.withTenantTx(ctx, async (tx) => {
      const inv = await row<DbInvoice>(tx, sql`select * from billing_invoice where id = ${found.id} for update`);
      if (!inv) return { outcome: 'unknown_reference' as const };
      if (inv.status === 'paid') return { outcome: 'duplicate' as const };
      if (inv.status !== 'open' || amountMinor === null || amountMinor < BigInt(inv.amount_minor) || (currency ?? inv.currency).toUpperCase() !== inv.currency) return { outcome: 'rejected' as const };
      await tx.execute(sql`update billing_invoice set status = 'paid', paid_at = now() where id = ${inv.id}`);
      if (inv.kind === 'topup') {
        await tx.execute(sql`insert into credit_grant (tenant_id, kind, amount, remaining, note) values (${inv.tenant_id}, 'topup', ${inv.credits}, ${inv.credits}, ${`Invoice ${inv.number}`})`);
      } else {
        const plan = (await this.plans()).find((p) => p.id === inv.plan_id);
        if (plan) {
          await this.activate(tx, inv.tenant_id, plan, inv.number);
          await this.seatLimitTx(tx, inv.tenant_id, plan.seats);
        }
      }
      return { outcome: 'applied' as const };
    });
  }

  /** Switches the plan, extends the period (a renewal on the same plan adds a month to the remaining time) and grants the plan's monthly credits. */
  private async activate(tx: Tx, tenantId: string, plan: PlanRow, invoiceNumber: string | null): Promise<void> {
    const cur = await row<{ plan_id: string; period_end: string | null }>(tx, sql`select plan_id, period_end from workspace_subscription where tenant_id = ${tenantId} for update`);
    const paid = BigInt(plan.priceMinor) > 0n;
    const base = cur && cur.plan_id === plan.id && cur.period_end && new Date(cur.period_end) > new Date() ? new Date(cur.period_end) : new Date();
    const end = paid ? new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), base.getUTCHours(), base.getUTCMinutes())) : null;
    await tx.execute(sql`insert into workspace_subscription (tenant_id, plan_id, status, period_start, period_end)
      values (${tenantId}, ${plan.id}, 'active', now(), ${end ? end.toISOString() : null})
      on conflict (tenant_id) do update set plan_id = excluded.plan_id, status = 'active', period_start = now(), period_end = excluded.period_end, updated_at = now()`);
    if (paid && plan.monthlyCredits > 0) {
      await tx.execute(sql`insert into credit_grant (tenant_id, kind, amount, remaining, expires_at, note)
        values (${tenantId}, 'plan', ${plan.monthlyCredits}, ${plan.monthlyCredits}, ${end!.toISOString()}, ${invoiceNumber ? `${plan.name} plan, invoice ${invoiceNumber}` : `${plan.name} plan`})`);
    }
  }

  private async seatLimitTx(tx: Tx, tenantId: string, seats: number): Promise<void> {
    const cur = await row<{ id: string }>(tx, sql`select id from usage_limit where metric = 'seats' and kind = 'stock' and subject_type = 'tenant' and subject_id is null limit 1`);
    if (cur) await tx.execute(sql`update usage_limit set max_value = ${seats}, enabled = true, updated_at = now() where id = ${cur.id}`);
    else await tx.execute(sql`insert into usage_limit (tenant_id, kind, metric, subject_type, subject_id, window_unit, window_size, max_value, enabled) values (${tenantId}, 'stock', 'seats', 'tenant', null, null, 1, ${seats}, true)`);
  }

  private async setSeatLimit(tenantId: string, seats: number): Promise<void> {
    await this.db.withTenantTx(systemContext(tenantId), (tx) => this.seatLimitTx(tx, tenantId, seats));
  }
}
