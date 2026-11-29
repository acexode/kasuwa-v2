import { createHmac, timingSafeEqual } from 'node:crypto';
import { decimalToMinor } from './fees';

/**
 * Payment gateway SPI. Drivers hold no state; credentials are passed in per call (they are stored encrypted per tenant).
 * Network access goes through `HttpClient` so tests substitute a fake and never reach a real gateway.
 */
export type HttpClient = (req: { method: 'POST' | 'GET'; url: string; headers: Record<string, string>; body?: unknown }) => Promise<{ status: number; body: unknown }>;

export type InitializeInput = {
  reference: string;
  amountMinor: bigint;
  currency: string;
  email: string | null;
  callbackUrl?: string;
  description?: string;
  secret: string;
};
export type InitializeResult = { url: string; providerRef: string | null };

export type WebhookEvent = {
  /** Provider-unique id used for deduplication. */
  eventId: string;
  kind: 'payment.succeeded' | 'payment.failed' | 'other';
  reference: string | null;
  amountMinor: bigint | null;
  currency: string | null;
  method: string | null;
  payerEmail: string | null;
  /** The fee the gateway says it charged, in minor units, when the payload carries one. */
  feeMinor: bigint | null;
  raw: Record<string, unknown>;
};

export type PaymentProvider = {
  readonly name: string;
  initialize(input: InitializeInput, http: HttpClient): Promise<InitializeResult>;
  /** `rawBody` is the exact bytes the gateway signed when available, else the canonical JSON of the parsed body. */
  verifySignature(rawBody: string, headers: Record<string, string | undefined>, secret: string): boolean;
  parseWebhook(body: Record<string, unknown>): WebhookEvent;
};

export const PAYMENT_PROVIDERS = Symbol('PAYMENT_PROVIDERS');
export const PAYMENT_HTTP = Symbol('PAYMENT_HTTP');

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null);

const wholeMinor = (v: unknown): bigint | null => {
  const s = str(v);
  return s && /^\d+$/.test(s) ? BigInt(s) : null;
};

/** Paystack: amounts in the currency's minor unit; the signature is HMAC-SHA512 of the body keyed with the secret key. */
export class PaystackProvider implements PaymentProvider {
  readonly name = 'paystack';

  async initialize(i: InitializeInput, http: HttpClient): Promise<InitializeResult> {
    const res = await http({
      method: 'POST', url: 'https://api.paystack.co/transaction/initialize', headers: { Authorization: `Bearer ${i.secret}`, 'Content-Type': 'application/json' },
      body: { reference: i.reference, amount: i.amountMinor.toString(), currency: i.currency, email: i.email ?? 'customer@example.com', callback_url: i.callbackUrl, metadata: { description: i.description } },
    });
    const data = asRecord(asRecord(res.body).data);
    const url = str(data.authorization_url);
    if (res.status >= 300 || !url) throw new Error(`Paystack rejected the request (${res.status})`);
    return { url, providerRef: str(data.access_code) };
  }

  verifySignature(rawBody: string, headers: Record<string, string | undefined>, secret: string): boolean {
    const given = headers['x-paystack-signature'];
    if (!given || !secret) return false;
    return safeEqual(createHmac('sha512', secret).update(rawBody).digest('hex'), given);
  }

  parseWebhook(body: Record<string, unknown>): WebhookEvent {
    const event = str(body.event) ?? '';
    const d = asRecord(body.data);
    const amount = str(d.amount);
    return {
      // Paystack sends no event id: event name plus transaction id is stable across redeliveries.
      eventId: `${event}:${str(d.id) ?? str(d.reference) ?? 'unknown'}`,
      kind: event === 'charge.success' ? 'payment.succeeded' : event === 'charge.failed' ? 'payment.failed' : 'other',
      reference: str(d.reference), amountMinor: amount && /^\d+$/.test(amount) ? BigInt(amount) : null, currency: str(d.currency), method: str(d.channel),
      payerEmail: str(asRecord(d.customer).email), feeMinor: wholeMinor(d.fees), raw: body,
    };
  }
}

/** Flutterwave: amounts in major units (decimal); webhook authenticity is a shared secret hash sent in `verif-hash`. */
export class FlutterwaveProvider implements PaymentProvider {
  readonly name = 'flutterwave';

  async initialize(i: InitializeInput, http: HttpClient): Promise<InitializeResult> {
    const major = `${i.amountMinor / 100n}.${(i.amountMinor % 100n).toString().padStart(2, '0')}`;
    const res = await http({
      method: 'POST', url: 'https://api.flutterwave.com/v3/payments', headers: { Authorization: `Bearer ${i.secret}`, 'Content-Type': 'application/json' },
      body: { tx_ref: i.reference, amount: major, currency: i.currency, redirect_url: i.callbackUrl, customer: { email: i.email ?? 'customer@example.com' }, customizations: { title: i.description } },
    });
    const link = str(asRecord(asRecord(res.body).data).link);
    if (res.status >= 300 || !link) throw new Error(`Flutterwave rejected the request (${res.status})`);
    return { url: link, providerRef: null };
  }

  verifySignature(_rawBody: string, headers: Record<string, string | undefined>, secret: string): boolean {
    const given = headers['verif-hash'];
    return !!given && !!secret && safeEqual(given, secret);
  }

  parseWebhook(body: Record<string, unknown>): WebhookEvent {
    const event = str(body.event) ?? str(body['event.type']) ?? '';
    const d = asRecord(body.data);
    const status = str(d.status)?.toLowerCase();
    const amount = typeof d.amount === 'number' || typeof d.amount === 'string' ? String(d.amount) : null;
    let minor: bigint | null = null;
    if (amount && /^\d+(\.\d{1,2})?$/.test(amount)) {
      const [w, f = ''] = amount.split('.');
      minor = BigInt(w!) * 100n + BigInt(f.padEnd(2, '0') || '0');
    }
    return {
      eventId: `${event}:${str(d.id) ?? str(d.tx_ref) ?? 'unknown'}`,
      kind: status === 'successful' ? 'payment.succeeded' : status === 'failed' ? 'payment.failed' : 'other',
      reference: str(d.tx_ref), amountMinor: minor, currency: str(d.currency), method: str(d.payment_type), payerEmail: str(asRecord(d.customer).email),
      // Flutterwave reports app_fee in major units; the amount parsing above uses the same two-decimal convention.
      feeMinor: decimalToMinor(d.app_fee), raw: body,
    };
  }
}

/**
 * Log driver: no network, no real money. Links point at a placeholder host and webhooks are signed with HMAC-SHA256 of the
 * body, so the whole flow (link, webhook, reconciliation) can be exercised in development and tests.
 */
export class LogPaymentProvider implements PaymentProvider {
  readonly name = 'log';
  readonly initialized: InitializeInput[] = [];

  async initialize(i: InitializeInput): Promise<InitializeResult> {
    this.initialized.push({ ...i, secret: '***' });
    return { url: `https://pay.invalid/log/${i.reference}`, providerRef: `log_${i.reference}` };
  }

  verifySignature(rawBody: string, headers: Record<string, string | undefined>, secret: string): boolean {
    const given = headers['x-log-signature'];
    return !!given && !!secret && safeEqual(createHmac('sha256', secret).update(rawBody).digest('hex'), given);
  }

  parseWebhook(body: Record<string, unknown>): WebhookEvent {
    const amount = str(body.amountMinor);
    return {
      eventId: str(body.eventId) ?? `log:${str(body.reference) ?? 'unknown'}`,
      kind: body.status === 'success' ? 'payment.succeeded' : body.status === 'failed' ? 'payment.failed' : 'other',
      reference: str(body.reference), amountMinor: amount && /^\d+$/.test(amount) ? BigInt(amount) : null, currency: str(body.currency), method: 'log', payerEmail: str(body.email), feeMinor: wholeMinor(body.feeMinor), raw: body,
    };
  }
}

/** Real HTTP client for production. Tests override PAYMENT_HTTP with a fake. */
export const fetchHttpClient: HttpClient = async (req) => {
  const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body === undefined ? undefined : JSON.stringify(req.body) });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Non-JSON error pages stay as text.
  }
  return { status: res.status, body };
};
