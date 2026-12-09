import { useMutation, useQueryClient } from '@tanstack/react-query';
import { usePortal } from '../portal/portal-context';
import { sampleClaim, type MdfClaimBody, type MdfClaimResult } from './mdf-claim.fixtures';

export type { MdfClaimBody, MdfClaimResult };

/**
 * Phase 2: upload each proof to POST /portal/files (octet-stream, x-file-name, x-file-type -> { data: { fileId } }),
 * then POST /portal/partner/mdf/:id/claim with the file ids. Phase 1 passes the file names through as ids.
 */
export function useClaimMdf(id: string) {
  const p = usePortal();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (b: MdfClaimBody): Promise<MdfClaimResult> => sampleClaim(id, b),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['portal', p.tenant, p.portal, '/portal/partner/mdf'] }),
  });
}
