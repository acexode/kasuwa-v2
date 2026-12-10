import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET /leads/capture-config (SALES_ADMIN). The secret itself is never returned again, only its last four characters. */
export type LeadCaptureConfig = { configured: false } | { configured: true; secretHint: string; source: string };

const KEY = () => qk(getTenant(), 'leads', 'capture-config');

/** GET /leads/capture-config (SALES_ADMIN, otherwise 403). */
export function useLeadCapture(enabled = true) {
  return useQuery({ queryKey: KEY(), enabled, queryFn: async () => (await api.get<{ data: LeadCaptureConfig }>('/leads/capture-config')).data });
}

/** POST /leads/capture-config/rotate-secret -> { data: { secret } } (SALES_ADMIN). The secret is shown once; the old one stops working at once. */
export function useRotateCaptureSecret() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post<{ data: { secret: string } }>('/leads/capture-config/rotate-secret')).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY() }),
    onError: (e) => notify.error(e),
  });
}
