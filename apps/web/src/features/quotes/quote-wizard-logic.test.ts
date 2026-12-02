import { describe, expect, it } from 'vitest';
import { canLeave, editsLines, lineBody, linesFromQuote, type WizardState } from './quote-wizard-logic';

const base: WizardState = { source: 'blank', dealId: '', copyId: '', name: '', termsOk: true, lines: [] };

describe('quote wizard logic', () => {
  it('needs a name for a blank start, a deal for a deal start, and a source quote plus name for a copy', () => {
    expect(canLeave('template', base)).toBe(false);
    expect(canLeave('template', { ...base, name: 'Q1' })).toBe(true);
    expect(canLeave('template', { ...base, source: 'deal' })).toBe(false);
    expect(canLeave('template', { ...base, source: 'deal', dealId: 'd1' })).toBe(true);
    expect(canLeave('template', { ...base, source: 'copy', name: 'x' })).toBe(false);
    expect(canLeave('template', { ...base, source: 'copy', name: 'x', copyId: 'q' })).toBe(true);
    expect(canLeave('template', { ...base, name: 'Q1', termsOk: false })).toBe(false);
  });
  it('blocks zero quantities and skips line editing for a deal', () => {
    const line = { key: 'a', productId: 'p', label: 'P', quantity: 0, discountPct: 0, unitPriceMinor: null };
    expect(canLeave('products', { ...base, lines: [line] })).toBe(false);
    expect(canLeave('products', { ...base, lines: [{ ...line, quantity: 2 }] })).toBe(true);
    expect(editsLines({ ...base, source: 'deal' })).toBe(false);
  });
  it('builds the line body without empty fields', () => {
    expect(lineBody([{ key: 'a', productId: 'p', label: 'P', quantity: 2, discountPct: 0, unitPriceMinor: null }, { key: 'b', productId: null, label: 'Fee', description: 'Fee', quantity: 1, discountPct: 5, unitPriceMinor: '1000' }]))
      .toEqual([{ productId: 'p', quantity: 2 }, { description: 'Fee', quantity: 1, discountPct: 5, unitPriceMinor: '1000' }]);
  });
  it('copies product lines for re-pricing and keeps manual prices, dropping bundle children', () => {
    const out = linesFromQuote([
      { productId: 'p', description: 'Plan', quantity: '3.00', discountPct: '10.00', unitPrice: { amountMinor: '500' } },
      { productId: 'c', parentLineId: 'x', description: 'Child', quantity: '1', discountPct: null, unitPrice: null },
      { productId: null, description: 'Setup', quantity: '1', discountPct: null, unitPrice: { amountMinor: '2500' } },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ productId: 'p', quantity: 3, discountPct: 10, unitPriceMinor: null });
    expect(out[1]).toMatchObject({ productId: null, description: 'Setup', unitPriceMinor: '2500' });
  });
});
