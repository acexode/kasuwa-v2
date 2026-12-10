import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PortalApiError } from '../portal/portal-client';
import { usePortal } from '../portal/portal-context';

export type Money = { amountMinor: string; currencyCode: string };
/** Input of the claim form. Only APPROVED or CLAIM_REJECTED requests accept it; the claim may not exceed the approved amount. */
export type MdfClaimBody = { claimAmount: Money; claimNotes?: string; evidence: File[] };
/** Response: the request, now CLAIM_SUBMITTED. */
export type MdfClaimResult = { id: string; status: 'CLAIM_SUBMITTED'; claimAmount: Money };

async function upload(f: File, token: string): Promise<string> {
  const res = await fetch('/api/v1/portal/partner/mdf-files', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(f.name), 'x-file-type': f.type || 'application/octet-stream' }, body: f });
  const json = (await res.json().catch(() => ({}))) as { data?: { fileId: string }; detail?: string };
  if (!res.ok || !json.data) throw new PortalApiError(res.status, 'Upload failed', json.detail ?? 'Upload failed');
  return json.data.fileId;
}

/**
 * Uploads each proof to POST /portal/partner/mdf-files (octet-stream, x-file-name, x-file-type -> { data: { fileId } }),
 * then POST /portal/partner/mdf/:id/claim { claimAmount, claimNotes?, evidenceFileIds }.
 */
export function useClaimMdf(id: string) {
  const p = usePortal();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (b: MdfClaimBody): Promise<MdfClaimResult> => {
      const evidenceFileIds = await Promise.all(b.evidence.map((f) => upload(f, p.token)));
      const r = await p.send<{ data: MdfClaimResult }>('POST', `/portal/partner/mdf/${id}/claim`, { claimAmount: b.claimAmount, claimNotes: b.claimNotes, evidenceFileIds });
      return r.data;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['portal', p.tenant, p.portal, '/portal/partner/mdf'] }),
  });
}
