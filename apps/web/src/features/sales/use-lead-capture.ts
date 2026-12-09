import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '../w24c/fixture-data';
import { leadCaptureFixture, type LeadCaptureConfig } from './lead-capture.fixtures';

export type { LeadCaptureConfig };

const KEY = ['lead-capture'];

/** Phase 2: GET /leads/capture-config -> { data: { configured, secretHint?, source? } } (SALES_ADMIN, otherwise 403). */
export function useLeadCapture(enabled = true) {
  return useFixtureQuery(KEY, leadCaptureFixture, enabled);
}

/** Phase 2: POST /leads/capture-config/rotate-secret -> { data: { secret } } (SALES_ADMIN). The secret is shown once; the old one stops working at once. */
export function useRotateCaptureSecret() {
  const write = useFixtureWriter<LeadCaptureConfig>(KEY);
  return useMutation({
    mutationFn: async () => {
      const bytes = crypto.getRandomValues(new Uint8Array(24));
      return { secret: Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('') };
    },
    onSuccess: (r) => write(() => ({ configured: true, secretHint: `…${r.secret.slice(-4)}`, source: 'Missed call' })),
    onError: (e) => notify.error(e),
  });
}
