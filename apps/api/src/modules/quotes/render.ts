import type { PdfDoc } from './pdf';

export const formatMoney = (minor: bigint | string | number, currency: string): string => {
  const n = BigInt(minor);
  const neg = n < 0n;
  const a = neg ? -n : n;
  const whole = (a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${currency} ${neg ? '-' : ''}${whole}.${(a % 100n).toString().padStart(2, '0')}`;
};

type M = { amountMinor?: string } | null | undefined;
const m = (v: M): bigint => (v?.amountMinor ? BigInt(v.amountMinor) : 0n);

export type RenderLine = { description?: string | null; quantity: string | number; unit_price?: M; discount_pct?: string | number | null; line_subtotal?: M; line_tax?: M; line_total?: M; parent_line_id?: string | null };
export type RenderDoc = { currency: string; subtotal?: M; discount_total?: M; tax_total?: M; wht_total?: M; total?: M; balance_due?: M };

/** Builds the fallback PDF content for quotes, orders and invoices. */
export function buildCommercePdf(title: string, meta: [string, string][], doc: RenderDoc, lines: RenderLine[], opts: { footer?: string; showBalance?: boolean } = {}): PdfDoc {
  const c = doc.currency;
  const totals: [string, string][] = [['Subtotal', formatMoney(m(doc.subtotal), c)]];
  if (m(doc.discount_total) > 0n) totals.push(['Discounts included', formatMoney(m(doc.discount_total), c)]);
  totals.push(['Tax', formatMoney(m(doc.tax_total), c)], ['Total', formatMoney(m(doc.total), c)]);
  if (m(doc.wht_total) > 0n) totals.push(['Withholding tax', formatMoney(m(doc.wht_total), c)]);
  if (opts.showBalance) totals.push(['Amount due', formatMoney(m(doc.balance_due), c)]);
  return {
    title, meta, totals, footer: opts.footer,
    table: {
      headers: ['Item', 'Qty', 'Unit price', 'Disc %', 'Net', 'Total'],
      widths: [210, 40, 80, 45, 60, 60],
      rows: lines.map((l) => [`${l.parent_line_id ? '  - ' : ''}${l.description ?? ''}`, String(l.quantity), formatMoney(m(l.unit_price), c), String(l.discount_pct ?? 0), formatMoney(m(l.line_subtotal), c), formatMoney(m(l.line_total), c)]),
    },
  };
}
