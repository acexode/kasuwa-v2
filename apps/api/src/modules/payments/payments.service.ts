import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { uuidv7 } from '@kasuwa/shared';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { conflict, notFound, unauthorized, unprocessable } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { BillingService } from '../billing-docs/billing.service';
import { CommerceSettingsService } from '../catalog/commerce-settings.service';
import { minorOf, money } from '../catalog/money';
import { writeTimeline } from '../workflows/timeline';
import { matchingRulesIn } from './matching-rules';
import { NO_FEE_TERMS, resolveFee, type FeeTerms } from './fees';
import { PAYMENT_HTTP, PAYMENT_PROVIDERS, type HttpClient, type PaymentProvider } from './provider';

type LinkRow = { id: string; invoice_id: string | null; quote_id: string | null; amount: { amountMinor: string; currencyCode: string }; provider: string; reference: string; url: string | null; status: string; programme_id: string | null };

export type WebhookOutcome = 'applied' | 'duplicate' | 'failed_payment' | 'ignored' | 'unknown_reference' | 'rejected';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly dbs: DbService,
    private readonly billing: BillingService,
    private readonly settings: CommerceSettingsService,
    private readonly outbox: OutboxService,
    private readonly crypto: EncryptionService,
    @Inject(PAYMENT_PROVIDERS) private readonly providers: PaymentProvider[],
    @Inject(PAYMENT_HTTP) private readonly http: HttpClient,
  ) {}

  private t<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.dbs.withTenantTx(ctx, fn);
  }

  provider(name: string): PaymentProvider {
    const p = this.providers.find((x) => x.name === name);
    if (!p) throw unprocessable(`Unknown payment provider "${name}"`);
    return p;
  }

  /* ---------- credentials ---------- */

  async saveConfig(ctx: RequestContext, provider: string, input: { secret: string; publicKey?: string; isActive?: boolean }) {
    this.provider(provider);
    await this.t(ctx, (tx) => tx.execute(sql`insert into payment_provider_config (tenant_id, provider, secret_enc, public_key, is_active)
      values (${ctx.tenantId}, ${provider}, ${this.crypto.encrypt(input.secret)}, ${input.publicKey ?? null}, ${input.isActive ?? true})
      on conflict (tenant_id, provider) do update set secret_enc = excluded.secret_enc, public_key = excluded.public_key, is_active = excluded.is_active, updated_at = now()`));
    return { provider, configured: true };
  }

  async listConfigs(ctx: RequestContext) {
    return this.t(ctx, (tx) => rows(tx, sql`select provider, public_key as "publicKey", is_active as "isActive", (secret_enc is not null) as configured, updated_at as "updatedAt",
      fee_percent_bps as "feePercentBps", fee_flat_minor::text as "feeFlatMinor", fee_cap_minor::text as "feeCapMinor" from payment_provider_config order by provider`));
  }

  /** Fee terms are kept apart from the keys, so changing them never needs the secret again. */
  async saveFeeTerms(ctx: RequestContext, provider: string, terms: { percentBps: number; flatMinor: string; capMinor: string | null }) {
    this.provider(provider);
    await this.t(ctx, (tx) => tx.execute(sql`insert into payment_provider_config (tenant_id, provider, fee_percent_bps, fee_flat_minor, fee_cap_minor)
      values (${ctx.tenantId}, ${provider}, ${terms.percentBps}, ${terms.flatMinor}::bigint, ${terms.capMinor}::bigint)
      on conflict (tenant_id, provider) do update set fee_percent_bps = excluded.fee_percent_bps, fee_flat_minor = excluded.fee_flat_minor, fee_cap_minor = excluded.fee_cap_minor, updated_at = now()`));
    return { provider, ...terms };
  }

  private async feeTermsOf(tx: Tx, provider: string): Promise<FeeTerms> {
    const r = await row<{ bps: number; flat: string; cap: string | null }>(tx, sql`select fee_percent_bps as bps, fee_flat_minor::text as flat, fee_cap_minor::text as cap from payment_provider_config where provider = ${provider}`);
    return r ? { percentBps: r.bps, flatMinor: BigInt(r.flat), capMinor: r.cap === null ? null : BigInt(r.cap) } : NO_FEE_TERMS;
  }

  private async secretOf(tx: Tx, provider: string): Promise<string | null> {
    const r = await row<{ secret_enc: string | null; is_active: boolean }>(tx, sql`select secret_enc, is_active from payment_provider_config where provider = ${provider}`);
    return r?.secret_enc && r.is_active ? this.crypto.decrypt(r.secret_enc) : null;
  }

  /* ---------- payment links ---------- */

  async createLink(ctx: RequestContext, input: { invoiceId?: string; quoteId?: string; amountMinor?: string; provider?: string; email?: string; callbackUrl?: string; expiresInHours?: number }) {
    if (!!input.invoiceId === !!input.quoteId) throw unprocessable('Provide exactly one of invoiceId or quoteId');
    return this.t(ctx, async (tx) => {
      const s = await this.settings.get(tx);
      const providerName = input.provider ?? s.defaultPaymentProvider;
      const provider = this.provider(providerName);
      let currency: string;
      let amount: bigint;
      let email = input.email ?? null;
      let description: string;
      let programmeId: string | null;
      if (input.invoiceId) {
        const inv = await row<{ id: string; invoice_number: string | null; kind: string; status: string; currency: string; balance_due: { amountMinor?: string } | null; contact_id: string | null; programme_id: string | null }>(
          tx, sql`select id, invoice_number, kind, status, currency, balance_due, contact_id, programme_id from invoice where id = ${input.invoiceId} and deleted_at is null`);
        if (!inv) throw notFound('Invoice not found');
        if (inv.kind !== 'INVOICE' || !['ISSUED', 'PARTIALLY_PAID'].includes(inv.status)) throw conflict('Payment links need an issued invoice with a balance');
        const balance = minorOf(inv.balance_due);
        amount = input.amountMinor ? BigInt(input.amountMinor) : balance;
        if (amount <= 0n || amount > balance) throw unprocessable('The amount must be between 1 and the balance due', [{ field: 'amountMinor', message: `Balance due is ${balance}` }]);
        currency = inv.currency;
        description = `Invoice ${inv.invoice_number}`;
        programmeId = inv.programme_id;
        if (!email && inv.contact_id) email = (await row<{ e: string | null }>(tx, sql`select emails->>'primaryEmail' as e from person where id = ${inv.contact_id}`))?.e ?? null;
      } else {
        const q = await row<{ id: string; quote_number: string | null; status: string; currency: string; total: { amountMinor?: string } | null; programme_id: string | null }>(
          tx, sql`select id, quote_number, status, currency, total, programme_id from quote where id = ${input.quoteId!} and deleted_at is null`);
        if (!q) throw notFound('Quote not found');
        if (!['APPROVED', 'SENT', 'ACCEPTED'].includes(q.status)) throw conflict('Payment links need an approved, sent or accepted quote');
        amount = input.amountMinor ? BigInt(input.amountMinor) : minorOf(q.total);
        if (amount <= 0n || amount > minorOf(q.total)) throw unprocessable('The amount must be between 1 and the quote total', [{ field: 'amountMinor', message: 'Out of range' }]);
        currency = q.currency;
        description = `Quote ${q.quote_number}`;
        programmeId = q.programme_id;
      }
      const secret = (await this.secretOf(tx, providerName)) ?? '';
      if (!secret && providerName !== 'log') throw unprocessable(`Payment provider "${providerName}" is not configured`);
      const reference = `kw_${randomBytes(12).toString('hex')}`;
      let init;
      try {
        init = await provider.initialize({ reference, amountMinor: amount, currency, email, callbackUrl: input.callbackUrl, description, secret }, this.http);
      } catch (e) {
        throw unprocessable((e as Error).message);
      }
      const id = uuidv7();
      const actor = JSON.stringify({ source: ctx.actor.type === 'user' ? 'MANUAL' : 'SYSTEM', id: ctx.memberId ?? ctx.actor.id, name: ctx.userName ?? '' });
      const expires = input.expiresInHours ? new Date(Date.now() + input.expiresInHours * 3_600_000).toISOString() : null;
      await tx.execute(sql`insert into payment_link (id, tenant_id, programme_id, created_by, updated_by, invoice_id, quote_id, amount, provider, reference, url, status, expires_at)
        values (${id}, ${ctx.tenantId}, ${programmeId}, ${actor}::jsonb, ${actor}::jsonb, ${input.invoiceId ?? null}, ${input.quoteId ?? null}, ${JSON.stringify(money(amount, currency))}::jsonb, ${providerName}, ${reference}, ${init.url}, 'ACTIVE', ${expires}::timestamptz)`);
      const target = input.invoiceId ? { object: 'invoice', id: input.invoiceId } : { object: 'quote', id: input.quoteId! };
      await writeTimeline(tx, ctx, { name: 'payment-link.created', targetObject: target.object, targetId: target.id, properties: { linkId: id, provider: providerName, amountMinor: amount.toString(), currency } });
      await this.outbox.emit(tx, ctx, { type: 'payment_link.created', object: 'paymentLink', recordId: id, payload: { ...(input.invoiceId ? { invoiceId: input.invoiceId } : { quoteId: input.quoteId }), url: init.url } });
      return { id, url: init.url, reference, provider: providerName, amount: money(amount, currency), status: 'ACTIVE' };
    });
  }

  /** The payment links raised for one invoice, newest first. */
  async listLinks(ctx: RequestContext, invoiceId: string) {
    return this.t(ctx, async (tx) => (await rows<{ id: string; url: string | null; reference: string | null; provider: string | null; amount: { amountMinor?: string; currencyCode?: string } | null; status: string; created_at: string; expires_at: string | null }>(
      tx, sql`select id, url, reference, provider, amount, status, created_at, expires_at from payment_link where invoice_id = ${invoiceId} and deleted_at is null order by created_at desc`,
    )).map((l) => ({ id: l.id, url: l.url ?? '', reference: l.reference ?? '', provider: l.provider ?? '', amount: { amountMinor: l.amount?.amountMinor ?? '0', currencyCode: l.amount?.currencyCode ?? '' }, status: l.status, createdAt: new Date(l.created_at).toISOString(), expiresAt: l.expires_at ? new Date(l.expires_at).toISOString() : null })));
  }

  async cancelLink(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const r = await row<{ id: string }>(tx, sql`update payment_link set status = 'CANCELLED', updated_at = now() where id = ${id} and status = 'ACTIVE' and deleted_at is null returning id`);
      if (!r) throw conflict('Only active payment links can be cancelled');
      return { id, status: 'CANCELLED' };
    });
  }

  /* ---------- webhook ---------- */

  /**
   * Verifies the gateway signature, deduplicates by provider event id and reconciles the payment, all in one transaction so
   * a crash never leaves a recorded event without its payment (the gateway would then retry and be told "duplicate").
   * Throws 401 for bad signatures; returns an outcome for everything else so gateways stop retrying.
   */
  async handleWebhook(tenantId: string, providerName: string, rawBody: string, headers: Record<string, string | undefined>, body: Record<string, unknown>): Promise<{ outcome: WebhookOutcome }> {
    const provider = this.providers.find((p) => p.name === providerName);
    if (!provider) throw notFound();
    const ctx = systemContext(tenantId);
    return this.t(ctx, async (tx) => {
      const secret = await this.secretOf(tx, providerName);
      if (!secret || !provider.verifySignature(rawBody, headers, secret)) throw unauthorized('Invalid webhook signature');
      const ev = provider.parseWebhook(body);
      const seen = await row<{ id: string }>(tx, sql`insert into payment_webhook_event (tenant_id, provider, event_id, outcome, payload) values (${tenantId}, ${providerName}, ${ev.eventId}, 'received', ${JSON.stringify(ev.raw)}::jsonb)
        on conflict (tenant_id, provider, event_id) do nothing returning id`);
      if (!seen) return { outcome: 'duplicate' as const };
      const finish = async (outcome: WebhookOutcome) => {
        await tx.execute(sql`update payment_webhook_event set outcome = ${outcome} where id = ${seen.id}`);
        return { outcome };
      };
      if (ev.kind === 'other' || !ev.reference) return finish('ignored');
      const link = await row<LinkRow>(tx, sql`select id, invoice_id, quote_id, amount, provider, reference, url, status, programme_id from payment_link where reference = ${ev.reference} and provider = ${providerName} for update`);
      if (!link) return finish('unknown_reference');
      if (ev.kind === 'payment.failed') return finish('failed_payment');
      const amount = ev.amountMinor ?? BigInt(link.amount.amountMinor);
      const currency = ev.currency ?? link.amount.currencyCode;
      const fee = resolveFee(ev.feeMinor, await this.feeTermsOf(tx, providerName), amount);
      const rules = await matchingRulesIn(tx);
      // Matching by link off: the payment is recorded on its own and waits in "Needs matching" instead of settling the invoice.
      if (link.invoice_id && rules.matchByLink) {
        const invoiceId = link.invoice_id;
        try {
          // Savepoint: a rejected payment (say, wrong currency) must not roll back the recorded event, or the gateway would retry forever.
          await tx.transaction((sp) => this.billing.applyPayment(sp, ctx, { invoiceId, amountMinor: amount, currency, provider: providerName, reference: ev.reference!, method: ev.method, payerEmail: ev.payerEmail, raw: ev.raw, paymentLinkId: link.id, feeMinor: fee.feeMinor, feeSource: fee.source }));
        } catch {
          return finish('rejected');
        }
      } else {
        // A quote deposit: there is no invoice yet, so the payment is recorded on its own and announced to workflows.
        const id = uuidv7();
        const ins = await row<{ id: string }>(tx, sql`insert into payment (id, tenant_id, programme_id, amount, provider, reference, status, method, paid_at, payer_email, raw, payment_link_id, fee_minor, fee_source)
          values (${id}, ${tenantId}, ${link.programme_id}, ${JSON.stringify(money(amount, currency))}::jsonb, ${providerName}, ${ev.reference}, 'SUCCEEDED', ${ev.method}, now(), ${ev.payerEmail}, ${JSON.stringify(ev.raw)}::jsonb, ${link.id}, ${fee.feeMinor === null ? null : fee.feeMinor.toString()}::bigint, ${fee.source})
          on conflict (tenant_id, provider, reference) where reference is not null do nothing returning id`);
        if (ins) {
          if (link.quote_id) await writeTimeline(tx, ctx, { name: 'payment.received', targetObject: 'quote', targetId: link.quote_id, properties: { paymentId: id, amountMinor: amount.toString(), currency } });
          await this.outbox.emitFor(tx, tenantId, ctx.actor, { type: 'payment.received', object: 'payment', recordId: id, payload: { quoteId: link.quote_id, invoiceId: link.invoice_id, amountMinor: amount.toString(), currency, provider: providerName, reference: ev.reference } });
        }
      }
      await tx.execute(sql`update payment_link set status = 'PAID', updated_at = now() where id = ${link.id}`);
      return finish('applied');
    });
  }

  /** Public webhook entry: the tenant is addressed by slug in the URL. */
  async tenantIdBySlug(slug: string): Promise<string> {
    const t = await this.dbs.withGlobalTx((tx) => row<{ id: string }>(tx, sql`select id from tenant where slug = ${slug} and status = 'active'`));
    if (!t) throw notFound();
    return t.id;
  }
}
