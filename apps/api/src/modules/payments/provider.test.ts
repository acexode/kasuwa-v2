import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FlutterwaveProvider, LogPaymentProvider, PaystackProvider, type HttpClient } from './provider';

const input = { reference: 'kw_abc', amountMinor: 123456n, currency: 'NGN', email: 'a@b.co', secret: 'sk_test_x', description: 'Invoice INV-1' };

describe('Paystack driver', () => {
  const p = new PaystackProvider();

  it('initialises with minor-unit amounts and returns the hosted link', async () => {
    const seen: unknown[] = [];
    const http: HttpClient = async (req) => {
      seen.push(req);
      return { status: 200, body: { data: { authorization_url: 'https://checkout.paystack.com/abc', access_code: 'abc' } } };
    };
    const r = await p.initialize(input, http);
    expect(r).toEqual({ url: 'https://checkout.paystack.com/abc', providerRef: 'abc' });
    expect(seen[0]).toMatchObject({ method: 'POST', url: 'https://api.paystack.co/transaction/initialize', headers: { Authorization: 'Bearer sk_test_x' }, body: { amount: '123456', reference: 'kw_abc', currency: 'NGN' } });
  });

  it('fails clearly when the gateway rejects', async () => {
    await expect(p.initialize(input, async () => ({ status: 401, body: { status: false } }))).rejects.toThrow(/Paystack rejected/);
  });

  it('verifies the HMAC-SHA512 signature and nothing else', () => {
    const raw = JSON.stringify({ event: 'charge.success', data: { id: 1 } });
    const sig = createHmac('sha512', 'sk_test_x').update(raw).digest('hex');
    expect(p.verifySignature(raw, { 'x-paystack-signature': sig }, 'sk_test_x')).toBe(true);
    expect(p.verifySignature(raw + ' ', { 'x-paystack-signature': sig }, 'sk_test_x')).toBe(false);
    expect(p.verifySignature(raw, { 'x-paystack-signature': sig }, 'other')).toBe(false);
    expect(p.verifySignature(raw, {}, 'sk_test_x')).toBe(false);
    expect(p.verifySignature(raw, { 'x-paystack-signature': sig }, '')).toBe(false);
  });

  it('parses a successful charge into a deduplicable event', () => {
    const e = p.parseWebhook({ event: 'charge.success', data: { id: 99, reference: 'kw_abc', amount: 123456, currency: 'NGN', channel: 'card', customer: { email: 'a@b.co' } } });
    expect(e).toMatchObject({ eventId: 'charge.success:99', kind: 'payment.succeeded', reference: 'kw_abc', amountMinor: 123456n, currency: 'NGN', method: 'card', payerEmail: 'a@b.co' });
    expect(p.parseWebhook({ event: 'charge.failed', data: { id: 1, reference: 'r' } }).kind).toBe('payment.failed');
    expect(p.parseWebhook({ event: 'transfer.success', data: {} }).kind).toBe('other');
  });
});

describe('Flutterwave driver', () => {
  const p = new FlutterwaveProvider();

  it('sends major-unit amounts', async () => {
    const seen: Parameters<HttpClient>[0][] = [];
    const r = await p.initialize(input, async (req) => {
      seen.push(req);
      return { status: 200, body: { status: 'success', data: { link: 'https://checkout.flutterwave.com/v3/hosted/pay/x' } } };
    });
    expect(r.url).toContain('flutterwave.com');
    expect((seen[0]!.body as { amount: string }).amount).toBe('1234.56');
    await expect(p.initialize(input, async () => ({ status: 200, body: { data: {} } }))).rejects.toThrow(/Flutterwave rejected/);
  });

  it('compares the verif-hash header with the configured secret hash', () => {
    expect(p.verifySignature('{}', { 'verif-hash': 'hash123' }, 'hash123')).toBe(true);
    expect(p.verifySignature('{}', { 'verif-hash': 'hash124' }, 'hash123')).toBe(false);
    expect(p.verifySignature('{}', {}, 'hash123')).toBe(false);
  });

  it('converts decimal amounts to minor units without float drift', () => {
    const e = p.parseWebhook({ event: 'charge.completed', data: { id: 5, tx_ref: 'kw_abc', amount: 1234.5, currency: 'NGN', status: 'successful', payment_type: 'card' } });
    expect(e).toMatchObject({ kind: 'payment.succeeded', reference: 'kw_abc', amountMinor: 123450n, eventId: 'charge.completed:5' });
    expect(p.parseWebhook({ event: 'charge.completed', data: { id: 6, tx_ref: 'r', amount: '0.07', status: 'successful' } }).amountMinor).toBe(7n);
    expect(p.parseWebhook({ event: 'charge.completed', data: { id: 7, tx_ref: 'r', amount: 10, status: 'failed' } }).kind).toBe('payment.failed');
  });
});

describe('log driver', () => {
  const p = new LogPaymentProvider();

  it('never touches the network and hides the secret in its record', async () => {
    const r = await p.initialize(input);
    expect(r.url).toBe('https://pay.invalid/log/kw_abc');
    expect(p.initialized[0]!.secret).toBe('***');
  });

  it('signs and verifies with HMAC-SHA256', () => {
    const raw = '{"a":1}';
    const sig = createHmac('sha256', 's').update(raw).digest('hex');
    expect(p.verifySignature(raw, { 'x-log-signature': sig }, 's')).toBe(true);
    expect(p.verifySignature(raw, { 'x-log-signature': sig }, 't')).toBe(false);
  });
});
