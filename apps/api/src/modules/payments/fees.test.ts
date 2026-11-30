import { describe, expect, it } from 'vitest';
import { calculateFee, decimalToMinor, resolveFee, type FeeTerms } from './fees';
import { PaystackProvider, FlutterwaveProvider } from './provider';

const terms = (percentBps: number, flatMinor = 0n, capMinor: bigint | null = null): FeeTerms => ({ percentBps, flatMinor, capMinor });

describe('calculateFee', () => {
  it('takes the percent, rounded half up, in minor units', () => {
    expect(calculateFee(terms(150), 128_450_000n)).toBe(1_926_750n);
    expect(calculateFee(terms(150), 100n)).toBe(2n);
    expect(calculateFee(terms(150), 99n)).toBe(1n);
  });
  it('adds the flat fee and honours the cap', () => {
    expect(calculateFee(terms(150, 10_000n), 1_000_000n)).toBe(25_000n);
    expect(calculateFee(terms(150, 10_000n, 200_000n), 1_000_000_000n)).toBe(200_000n);
  });
  it('never exceeds the amount and is zero for nothing', () => {
    expect(calculateFee(terms(0, 5_000n), 3_000n)).toBe(3_000n);
    expect(calculateFee(terms(150), 0n)).toBe(0n);
  });
});

describe('resolveFee', () => {
  it('prefers what the provider reported, even zero', () => {
    expect(resolveFee(7_500n, terms(150), 1_000_000n)).toEqual({ feeMinor: 7_500n, source: 'PROVIDER' });
    expect(resolveFee(0n, terms(150), 1_000_000n)).toEqual({ feeMinor: 0n, source: 'PROVIDER' });
  });
  it('falls back to the configured terms', () => {
    expect(resolveFee(null, terms(150), 1_000_000n)).toEqual({ feeMinor: 15_000n, source: 'CALCULATED' });
  });
  it('is unknown with neither', () => {
    expect(resolveFee(null, terms(0), 1_000_000n)).toEqual({ feeMinor: null, source: null });
  });
});

describe('decimalToMinor', () => {
  it('reads major-unit decimals', () => {
    expect(decimalToMinor(192.5)).toBe(19_250n);
    expect(decimalToMinor('0.07')).toBe(7n);
    expect(decimalToMinor('10')).toBe(1_000n);
    expect(decimalToMinor('1.005')).toBe(101n);
    expect(decimalToMinor('abc')).toBeNull();
    expect(decimalToMinor(-1)).toBeNull();
    expect(decimalToMinor(undefined)).toBeNull();
  });
});

describe('fees in gateway payloads', () => {
  it('reads Paystack data.fees (minor units)', () => {
    const ev = new PaystackProvider().parseWebhook({ event: 'charge.success', data: { id: 1, reference: 'r', amount: 5_000_000, currency: 'NGN', fees: 75_000, customer: { email: 'a@b.co' } } });
    expect(ev.feeMinor).toBe(75_000n);
    expect(new PaystackProvider().parseWebhook({ event: 'charge.success', data: { id: 1, reference: 'r', amount: 100 } }).feeMinor).toBeNull();
  });
  it('reads Flutterwave app_fee (major units)', () => {
    const ev = new FlutterwaveProvider().parseWebhook({ event: 'charge.completed', data: { id: 9, tx_ref: 'r', status: 'successful', amount: 50000, currency: 'NGN', app_fee: 700.5 } });
    expect(ev.feeMinor).toBe(70_050n);
    expect(new FlutterwaveProvider().parseWebhook({ event: 'charge.completed', data: { id: 9, tx_ref: 'r', status: 'successful', amount: 1 } }).feeMinor).toBeNull();
  });
});
