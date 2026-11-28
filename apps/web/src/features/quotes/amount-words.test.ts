import { describe, expect, it } from 'vitest';
import { amountInWords } from './amount-words';

describe('amountInWords', () => {
  it('spells out a quote total', () => {
    expect(amountInWords('1983891000')).toBe('Nineteen million, eight hundred and thirty-eight thousand, nine hundred and ten naira only');
  });
  it('adds minor units and handles zero', () => {
    expect(amountInWords('150')).toBe('One naira and fifty kobo only');
    expect(amountInWords('0')).toBe('Zero naira only');
  });
});
