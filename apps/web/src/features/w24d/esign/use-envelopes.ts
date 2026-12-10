import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

export type EnvelopeStatus = 'DRAFT' | 'SENT' | 'IN_PROGRESS' | 'COMPLETED' | 'DECLINED' | 'VOIDED' | 'EXPIRED';
export type EnvelopeSigner = {
  id: string; name: string; email: string; role: string; order: number; status: string; signedAt: string | null; firstViewedAt: string | null;
  lastViewedAt: string | null; viewCount: number; viewSeconds: number; declinedAt: string | null; declineReason: string | null;
};
/** GET /esign/envelopes/:id -> { data } (apps/api esign.service.ts detail). The list route answers the same shape without `signers` and `fields`. */
export type EnvelopeDetail = {
  id: string; name: string; status: EnvelopeStatus; subject: string | null; message: string | null; target: { object: string; id: string } | null;
  sourceFileId: string | null; signedFileId: string | null; certificateFileId: string | null; documentHash: string | null; signedHash: string | null;
  signingOrder: string; requireOtp: boolean; isProposal: boolean; sentAt: string | null; completedAt: string | null; expiresAt: string | null; createdAt: string;
  signers: EnvelopeSigner[]; fields: unknown[];
};
/** GET /esign/envelopes/:id/audit -> { data: [...] }, a hash-chained event log. */
export type EnvelopeAuditEvent = { type: string; signerId: string | null; ip: string | null; detail: unknown; prevHash: string | null; hash: string; at: string };
/** GET /esign/envelopes/:id/downloads -> { data: { original, signed, certificate } } (signed links, null when the file does not exist yet). */
export type EnvelopeDownloads = { original: string | null; signed: string | null; certificate: string | null };

/** One row of GET /esign/envelopes?object=&id= (the detail shape without signers and fields). */
export type EnvelopeRow = Omit<EnvelopeDetail, 'signers' | 'fields'>;

export const useEnvelopes = (object: string, recordId: string, enabled = true) =>
  useQuery({
    queryKey: qk(getTenant(), 'envelopes', object, recordId),
    enabled,
    queryFn: async () => (await api.get<{ data: EnvelopeRow[] }>('/esign/envelopes', { query: { object, id: recordId } })).data,
  });

const detailKey = (id: string) => qk(getTenant(), 'esign', 'envelope', id);

/** GET /esign/envelopes/:id with the signers (the list route leaves them out). */
export const useEnvelopeDetail = (id: string) =>
  useQuery({ queryKey: detailKey(id), queryFn: async () => (await api.get<{ data: EnvelopeDetail }>(`/esign/envelopes/${id}`)).data });

export const useEnvelopeAudit = (id: string) =>
  useQuery({ queryKey: qk(getTenant(), 'esign', 'audit', id), queryFn: async () => (await api.get<{ data: EnvelopeAuditEvent[] }>(`/esign/envelopes/${id}/audit`)).data });

/** The links are signed and short-lived, so they are fetched fresh each time the sheet opens. */
export const useEnvelopeDownloads = (id: string) =>
  useQuery({ queryKey: qk(getTenant(), 'esign', 'downloads', id), gcTime: 0, queryFn: async () => (await api.get<{ data: EnvelopeDownloads }>(`/esign/envelopes/${id}/downloads`)).data });

type Action = { id: string; kind: 'send' | 'remind' | 'void'; reason?: string };

/** POST /esign/envelopes/:id/send | /remind | /void { reason } (ESIGN_SEND flag; the API answers 403 without it). */
export function useEnvelopeAction(object: string, recordId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: Action) => { await api.post(`/esign/envelopes/${a.id}/${a.kind}`, a.kind === 'void' ? { reason: a.reason || undefined } : undefined); },
    onSuccess: (_d, a) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'envelopes', object, recordId) });
      void qc.invalidateQueries({ queryKey: detailKey(a.id) });
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'esign', 'audit', a.id) });
    },
  });
}
