import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '@/features/settings/fixture-data';
import { paymentLinksFixture, type PaymentLinkRow } from './payment-links.fixtures';

const key = (invoiceId: string) => ['payment-links', invoiceId];

/** Phase 2: GET /records/paymentLink filtered by invoiceId. */
export function usePaymentLinks(invoiceId: string) {
  return useFixtureQuery(key(invoiceId), paymentLinksFixture);
}

/** Phase 2: POST /payment-links/:id/cancel (PAYMENT_LINK_CREATE); only ACTIVE links can be cancelled (409 otherwise). */
export function useCancelPaymentLink(invoiceId: string) {
  const write = useFixtureWriter<PaymentLinkRow[]>(key(invoiceId));
  return useMutation({
    mutationFn: async (id: string) => ({ id, status: 'CANCELLED' as const }),
    onSuccess: ({ id }) => write((list) => list.map((l) => (l.id === id ? { ...l, status: 'CANCELLED' } : l))),
    onError: (e) => notify.error(e),
  });
}
