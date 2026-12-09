// W24-A phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '@/features/settings/fixture-data';
import type { Money } from '@/features/catalog/commerce';

/**
 * A payment link on an invoice. The create route answers { id, url, reference, provider, amount } (PayLink in payment-link-card.tsx);
 * `status` is payment_link.status. Phase 2 reads them with GET /records/paymentLink filtered by invoiceId.
 */
export type PaymentLinkRow = { id: string; url: string; reference: string; provider: string; amount: Money; status: 'ACTIVE' | 'PAID' | 'CANCELLED' | 'EXPIRED'; createdAt: string; expiresAt: string | null };

const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString();
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

export const paymentLinksFixture = (v: FixtureVariant): PaymentLinkRow[] => (v === 'empty' ? [] : [
  { id: 'pl-1', url: 'https://pay.kasuwa.test/l/KSW-7QH2M', reference: 'KSW-7QH2M', provider: 'paystack', amount: { amountMinor: '45000000', currencyCode: 'NGN' }, status: 'ACTIVE', createdAt: day(1), expiresAt: inDays(6) },
  { id: 'pl-2', url: 'https://pay.kasuwa.test/l/KSW-3LD9A', reference: 'KSW-3LD9A', provider: 'flutterwave', amount: { amountMinor: '45000000', currencyCode: 'NGN' }, status: 'CANCELLED', createdAt: day(6), expiresAt: null },
]);
