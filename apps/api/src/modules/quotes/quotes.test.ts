import { describe, expect, it } from 'vitest';
import { renderPdf } from './pdf';
import { canTransition, isExpired, isOpenForExpiry, needsApproval, QUOTE_TRANSITIONS, type QuoteStatus } from './quote-status';
import { buildCommercePdf, formatMoney } from './render';

describe('quote status machine', () => {
  it('allows the documented path and nothing that skips approval or reopens a closed quote', () => {
    expect(canTransition('DRAFT', 'IN_REVIEW')).toBe(true);
    expect(canTransition('IN_REVIEW', 'APPROVED')).toBe(true);
    expect(canTransition('APPROVED', 'SENT')).toBe(true);
    expect(canTransition('SENT', 'ACCEPTED')).toBe(true);
    expect(canTransition('IN_REVIEW', 'SENT')).toBe(false);
    expect(canTransition('DRAFT', 'ACCEPTED')).toBe(false);
    for (const final of ['ACCEPTED', 'REJECTED', 'EXPIRED'] as QuoteStatus[]) expect(QUOTE_TRANSITIONS[final]).toEqual([]);
  });

  it('gates only discounts strictly above the threshold, and only when one is set', () => {
    expect(needsApproval(10, 10)).toBe(false);
    expect(needsApproval(10.01, 10)).toBe(true);
    expect(needsApproval(50, null)).toBe(false);
    expect(needsApproval(null, 10)).toBe(false);
    expect(needsApproval(0, 0)).toBe(false);
    expect(needsApproval(0.5, 0)).toBe(true);
  });

  it('knows which quotes can lapse and when', () => {
    expect(isOpenForExpiry('SENT')).toBe(true);
    expect(isOpenForExpiry('ACCEPTED')).toBe(false);
    expect(isOpenForExpiry('IN_REVIEW')).toBe(false);
    expect(isExpired('2026-01-01', '2026-01-02')).toBe(true);
    expect(isExpired('2026-01-02', '2026-01-02')).toBe(false);
    expect(isExpired(null, '2026-01-02')).toBe(false);
  });
});

describe('money formatting', () => {
  it('groups thousands and keeps two decimals', () => {
    expect(formatMoney(123456789n, 'NGN')).toBe('NGN 1,234,567.89');
    expect(formatMoney('5', 'USD')).toBe('USD 0.05');
    expect(formatMoney(-250n, 'NGN')).toBe('NGN -2.50');
    expect(formatMoney(0n, 'NGN')).toBe('NGN 0.00');
  });
});

describe('built-in PDF renderer', () => {
  const doc = buildCommercePdf('Quote Q-00001', [['Customer', 'Zenith (Foods)']], { currency: 'NGN', subtotal: { amountMinor: '200000' }, tax_total: { amountMinor: '15000' }, total: { amountMinor: '215000' } },
    [{ description: 'Laptop \\ 15"', quantity: '2', unit_price: { amountMinor: '100000' }, discount_pct: '0', line_subtotal: { amountMinor: '200000' }, line_total: { amountMinor: '215000' } }]);

  it('produces a structurally valid single-page PDF with escaped text', () => {
    const buf = renderPdf(doc);
    const s = buf.toString('latin1');
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s).toContain('(Quote Q-00001) Tj');
    expect(s).toContain('Zenith \\(Foods\\)');
    expect(s).toContain('Laptop \\\\ 15');
    expect(s).toContain('NGN 2,150.00');
    expect(s).toContain('/Count 1');
    // the xref offsets must point at "N 0 obj"
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...s.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(s.slice(o, o + 8)).toBe(`${i + 1} 0 obj\n`));
  });

  it('flows long tables onto further pages and replaces characters outside Latin-1', () => {
    const rows = Array.from({ length: 120 }, (_, i) => [`Line ${i} ₦`, '1', 'NGN 1.00', '0', 'NGN 1.00', 'NGN 1.00']);
    const s = renderPdf({ title: 'Long', table: { headers: ['Item', 'Qty', 'Unit', 'Disc', 'Net', 'Total'], rows } }).toString('latin1');
    expect(Number(/\/Count (\d+)/.exec(s)![1])).toBeGreaterThan(2);
    expect(s).toContain('Line 119 ?');
  });
});
