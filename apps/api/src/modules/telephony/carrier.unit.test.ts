import { describe, expect, it } from 'vitest';
import { carrierOf } from './carrier';

describe('carrierOf', () => {
  it('names Nigerian networks by prefix', () => {
    expect(carrierOf('+2348031234567')).toBe('MTN');
    expect(carrierOf('+2348021234567')).toBe('Airtel');
    expect(carrierOf('+2348051234567')).toBe('Glo');
    expect(carrierOf('+2348091234567')).toBe('9mobile');
  });
  it('names Ghanaian networks by prefix', () => {
    expect(carrierOf('+233241234567')).toBe('MTN');
    expect(carrierOf('+233201234567')).toBe('Telecel');
    expect(carrierOf('+233261234567')).toBe('AT');
  });
  it('returns null for unknown, malformed or foreign numbers', () => {
    expect(carrierOf('+2349991234567')).toBeNull();
    expect(carrierOf('+23480312345')).toBeNull();
    expect(carrierOf('+14155550123')).toBeNull();
    expect(carrierOf(null)).toBeNull();
  });
});
