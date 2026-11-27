import { describe, expect, it } from 'vitest';
import { addTo, mergeTotals, weigh } from './money';

describe('money helpers', () => {
  it('weighs by percent with half-up rounding in bigint', () => {
    expect(weigh({ amountMinor: '1000000', currencyCode: 'NGN' }, 25)).toEqual({ amountMinor: '250000', currencyCode: 'NGN' });
    expect(weigh({ amountMinor: '101', currencyCode: 'NGN' }, 50)).toEqual({ amountMinor: '51', currencyCode: 'NGN' });
    expect(weigh({ amountMinor: '9007199254740993000', currencyCode: 'NGN' }, 100).amountMinor).toBe('9007199254740993000');
    expect(weigh({ amountMinor: '1000', currencyCode: 'NGN' }, 0).amountMinor).toBe('0');
    expect(weigh({ amountMinor: '1000', currencyCode: 'NGN' }, 12.5).amountMinor).toBe('125');
  });
  it('sums per currency', () => {
    const t: Record<string, string> = {};
    addTo(t, { amountMinor: '100', currencyCode: 'NGN' });
    addTo(t, { amountMinor: '50', currencyCode: 'USD' });
    addTo(t, { amountMinor: '25', currencyCode: 'NGN' });
    addTo(t, null);
    mergeTotals(t, { NGN: '5' });
    expect(t).toEqual({ NGN: '130', USD: '50' });
  });
});
