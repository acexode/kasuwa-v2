import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Money } from '@/features/catalog/commerce';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET /payment-links?invoiceId=: a payment link raised for the invoice, newest first. */
export type PaymentLinkRow = { id: string; url: string; reference: string; provider: string; amount: Money; status: 'ACTIVE' | 'PAID' | 'CANCELLED' | 'EXPIRED'; createdAt: string; expiresAt: string | null };

const key = (invoiceId: string) => qk(getTenant(), 'payment-links', invoiceId);

export function usePaymentLinks(invoiceId: string) {
  return useQuery({ queryKey: key(invoiceId), queryFn: async () => (await api.get<ItemResponse<PaymentLinkRow[]>>('/payment-links', { query: { invoiceId } })).data });
}

/** PAYMENT_LINK_CREATE flag; only ACTIVE links can be cancelled (409 otherwise). */
export function useCancelPaymentLink(invoiceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await api.post<ItemResponse<{ id: string; status: string }>>(`/payment-links/${id}/cancel`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: key(invoiceId) }),
    onError: (e) => notify.error(e),
  });
}
