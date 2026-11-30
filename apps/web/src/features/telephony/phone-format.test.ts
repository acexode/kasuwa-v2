import { describe, expect, it } from 'vitest';
import { prettyNumber } from './phone-format';

describe('prettyNumber', () => {
  it('groups Nigerian and Ghanaian numbers', () => {
    expect(prettyNumber('+2348065550190')).toBe('+234 806 555 0190');
    expect(prettyNumber('+233245550102')).toBe('+233 24 555 0102');
  });
  it('leaves other numbers and empty values alone', () => {
    expect(prettyNumber('+447700900123')).toBe('+447700900123');
    expect(prettyNumber(null)).toBeNull();
  });
});
