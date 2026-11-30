import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row, rows, type Tx } from '../../core/db/db.service';
import { DEFAULT_SCHEDULE, normaliseSchedule, type ReminderSchedule } from '../billing-docs/reminder-schedule';
import { defaultRules, type TaxKind, type TaxRule } from './tax';

export type CommerceSettings = {
  defaultCurrency: string;
  taxInclusive: boolean;
  paymentTermsDays: number;
  quoteValidityDays: number;
  prefixes: { quote: string; order: string; po: string; invoice: string; creditNote: string };
  numberPadding: number;
  discountThresholdPct: number | null;
  discountApprovalProcessId: string | null;
  defaultPaymentProvider: string;
  einvoiceProvider: string;
  sellerTin: string | null;
  invoiceReminders: ReminderSchedule;
  /** Issuing an invoice also sends it to the customer on these channels. */
  autoSendInvoices: AutoSend;
};

export type AutoSend = { enabled: boolean; channels: ('whatsapp' | 'email')[] };
const AUTO_SEND_OFF: AutoSend = { enabled: false, channels: ['whatsapp', 'email'] };

/** Reads the stored value; unknown channels are dropped and an empty list falls back to both. */
export const normaliseAutoSend = (input: unknown): AutoSend => {
  if (!input || typeof input !== 'object') return AUTO_SEND_OFF;
  const i = input as { enabled?: unknown; channels?: unknown };
  const ch = Array.isArray(i.channels) ? [...new Set(i.channels.filter((c): c is 'whatsapp' | 'email' => c === 'whatsapp' || c === 'email'))] : [];
  return { enabled: i.enabled === true, channels: ch.length ? ch : AUTO_SEND_OFF.channels };
};

export type NumberKind = 'quote' | 'order' | 'po' | 'invoice' | 'creditNote';

type SettingRow = {
  default_currency: string; tax_inclusive: boolean; payment_terms_days: number; quote_validity_days: number;
  quote_prefix: string; order_prefix: string; po_prefix: string; invoice_prefix: string; credit_note_prefix: string; number_padding: number;
  discount_threshold_pct: string | null; discount_approval_process_id: string | null; default_payment_provider: string; einvoice_provider: string; seller_tin: string | null; invoice_reminders: unknown; auto_send_invoices: unknown;
};

const DEFAULTS: CommerceSettings = {
  defaultCurrency: 'NGN', taxInclusive: false, paymentTermsDays: 14, quoteValidityDays: 30,
  prefixes: { quote: 'Q-', order: 'SO-', po: 'PO-', invoice: 'INV-', creditNote: 'CN-' }, numberPadding: 5,
  discountThresholdPct: null, discountApprovalProcessId: null, defaultPaymentProvider: 'log', einvoiceProvider: 'log', sellerTin: null, invoiceReminders: DEFAULT_SCHEDULE, autoSendInvoices: AUTO_SEND_OFF,
};

export const formatDocNumber = (prefix: string, n: bigint | number, padding: number): string => `${prefix}${String(n).padStart(padding, '0')}`;

@Injectable()
export class CommerceSettingsService {
  async get(tx: Tx): Promise<CommerceSettings> {
    const r = await row<SettingRow>(tx, sql`select * from commerce_setting limit 1`);
    if (!r) return DEFAULTS;
    return {
      defaultCurrency: r.default_currency, taxInclusive: r.tax_inclusive, paymentTermsDays: r.payment_terms_days, quoteValidityDays: r.quote_validity_days,
      prefixes: { quote: r.quote_prefix, order: r.order_prefix, po: r.po_prefix, invoice: r.invoice_prefix, creditNote: r.credit_note_prefix },
      numberPadding: r.number_padding,
      discountThresholdPct: r.discount_threshold_pct === null ? null : Number(r.discount_threshold_pct),
      discountApprovalProcessId: r.discount_approval_process_id,
      defaultPaymentProvider: r.default_payment_provider, einvoiceProvider: r.einvoice_provider, sellerTin: r.seller_tin, invoiceReminders: normaliseSchedule(r.invoice_reminders), autoSendInvoices: normaliseAutoSend(r.auto_send_invoices),
    };
  }

  async update(tx: Tx, tenantId: string, p: Partial<Omit<CommerceSettings, 'prefixes'>> & { prefixes?: Partial<CommerceSettings['prefixes']> }): Promise<CommerceSettings> {
    const cur = await this.get(tx);
    const n: CommerceSettings = { ...cur, ...p, prefixes: { ...cur.prefixes, ...(p.prefixes ?? {}) } };
    await tx.execute(sql`insert into commerce_setting (tenant_id, default_currency, tax_inclusive, payment_terms_days, quote_validity_days, quote_prefix, order_prefix, po_prefix, invoice_prefix,
        credit_note_prefix, number_padding, discount_threshold_pct, discount_approval_process_id, default_payment_provider, einvoice_provider, seller_tin, invoice_reminders, auto_send_invoices)
      values (${tenantId}, ${n.defaultCurrency}, ${n.taxInclusive}, ${n.paymentTermsDays}, ${n.quoteValidityDays}, ${n.prefixes.quote}, ${n.prefixes.order}, ${n.prefixes.po}, ${n.prefixes.invoice},
        ${n.prefixes.creditNote}, ${n.numberPadding}, ${n.discountThresholdPct}, ${n.discountApprovalProcessId}, ${n.defaultPaymentProvider}, ${n.einvoiceProvider}, ${n.sellerTin}, ${JSON.stringify(n.invoiceReminders)}::jsonb, ${JSON.stringify(n.autoSendInvoices)}::jsonb)
      on conflict (tenant_id) do update set default_currency = excluded.default_currency, tax_inclusive = excluded.tax_inclusive, payment_terms_days = excluded.payment_terms_days,
        quote_validity_days = excluded.quote_validity_days, quote_prefix = excluded.quote_prefix, order_prefix = excluded.order_prefix, po_prefix = excluded.po_prefix,
        invoice_prefix = excluded.invoice_prefix, credit_note_prefix = excluded.credit_note_prefix, number_padding = excluded.number_padding,
        discount_threshold_pct = excluded.discount_threshold_pct, discount_approval_process_id = excluded.discount_approval_process_id,
        default_payment_provider = excluded.default_payment_provider, einvoice_provider = excluded.einvoice_provider, seller_tin = excluded.seller_tin, invoice_reminders = excluded.invoice_reminders, auto_send_invoices = excluded.auto_send_invoices, updated_at = now()`);
    return n;
  }

  /** Atomic per-tenant counter (the upsert takes a row lock until commit), so concurrent writers never get the same number. */
  async nextNumber(tx: Tx, tenantId: string, kind: NumberKind): Promise<string> {
    const s = await this.get(tx);
    const r = await row<{ last_value: string }>(tx, sql`insert into commerce_counter (tenant_id, kind, last_value) values (${tenantId}, ${kind}, 1)
      on conflict (tenant_id, kind) do update set last_value = commerce_counter.last_value + 1 returning last_value::text`);
    return formatDocNumber(s.prefixes[kind], BigInt(r!.last_value), s.numberPadding);
  }

  /** Tenant tax rules; when the tenant defines no VAT rule the statutory 7.5% applies to STANDARD-rated lines. */
  async taxRules(tx: Tx): Promise<TaxRule[]> {
    const r = await rows<{ code: string; kind: string; tax_category: string; rate_bps: number }>(tx, sql`select code, kind, tax_category, rate_bps from tax_rule where is_active and deleted_at is null order by created_at`);
    const rules: TaxRule[] = r.map((x) => ({ code: x.code, kind: x.kind as TaxKind, category: x.tax_category, rateBps: x.rate_bps }));
    return rules.some((x) => x.kind === 'VAT') ? rules : [...defaultRules(), ...rules];
  }
}
