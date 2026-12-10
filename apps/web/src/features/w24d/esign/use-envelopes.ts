import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useSampleMutation, useSampleQuery } from '../sample';
import { SAMPLE_AUDIT, SAMPLE_DOWNLOADS, SAMPLE_SIGNERS } from './envelopes.fixtures';

export type EnvelopeStatus = 'DRAFT' | 'SENT' | 'IN_PROGRESS' | 'COMPLETED' | 'DECLINED' | 'VOIDED' | 'EXPIRED';
export type EnvelopeSigner = {
  id: string; name: string; email: string; role: string; order: number; status: string; signedAt: string | null; firstViewedAt: string | null;
  lastViewedAt: string | null; viewCount: number; viewSeconds: number; declinedAt: string | null; declineReason: string | null;
};
/** Mirrors GET /esign/envelopes/:id -> { data } (apps/api esign.service.ts detail). The list route answers the same shape without `signers` and `fields`. */
export type EnvelopeDetail = {
  id: string; name: string; status: EnvelopeStatus; subject: string | null; message: string | null; target: { object: string; id: string } | null;
  sourceFileId: string | null; signedFileId: string | null; certificateFileId: string | null; documentHash: string | null; signedHash: string | null;
  signingOrder: string; requireOtp: boolean; isProposal: boolean; sentAt: string | null; completedAt: string | null; expiresAt: string | null; createdAt: string;
  signers: EnvelopeSigner[]; fields: unknown[];
};
/** Mirrors GET /esign/envelopes/:id/audit -> { data: [...] }, a hash-chained event log. */
export type EnvelopeAuditEvent = { type: string; signerId: string | null; ip: string | null; detail: unknown; prevHash: string | null; hash: string; at: string };
/** Mirrors GET /esign/envelopes/:id/downloads -> { data: { original, signed, certificate } } (signed links, null when the file does not exist yet). */
export type EnvelopeDownloads = { original: string | null; signed: string | null; certificate: string | null };

/** One row of GET /esign/envelopes?object=&id= (the detail shape without signers and fields). This list is the real API, not sample data. */
export type EnvelopeRow = Omit<EnvelopeDetail, 'signers' | 'fields'>;

export const useEnvelopes = (object: string, recordId: string, enabled = true) =>
  useQuery({
    queryKey: qk(getTenant(), 'envelopes', object, recordId),
    enabled,
    queryFn: async () => (await api.get<{ data: EnvelopeRow[] }>('/esign/envelopes', { query: { object, id: recordId } })).data,
  });

/** Sample until the list route (or a per-envelope detail call) returns signers: GET /esign/envelopes/:id -> data.signers. Unknown ids have none. */
export const useEnvelopeSigners = (id: string) =>
  useSampleQuery<EnvelopeSigner[]>(['envelope-signers', id], () => ({ populated: SAMPLE_SIGNERS[id] ?? [], empty: [] }));

export const useEnvelopeAudit = (id: string) =>
  useSampleQuery<EnvelopeAuditEvent[]>(['envelope-audit', id], () => ({ populated: SAMPLE_AUDIT[id] ?? SAMPLE_AUDIT['env-1']!.slice(0, 2), empty: [] }));

export const useEnvelopeDownloads = (id: string) =>
  useSampleQuery<EnvelopeDownloads>(['envelope-downloads', id], () => ({ populated: SAMPLE_DOWNLOADS[id] ?? { original: null, signed: null, certificate: null }, empty: { original: null, signed: null, certificate: null } }));

type Action = { id: string; kind: 'send' | 'remind' | 'void'; reason?: string };
/** Status changes made through the actions below, applied over the real rows until phase 2 posts them. */
export const useEnvelopeOverrides = (object: string, recordId: string) =>
  useSampleQuery<Record<string, EnvelopeStatus>>(['envelope-overrides', object, recordId], () => ({ populated: {}, empty: {} }));

/** POST /esign/envelopes/:id/send | /remind | /void { reason } */
export const useEnvelopeAction = (object: string, recordId: string) =>
  useSampleMutation<Record<string, EnvelopeStatus>, Action>(['envelope-overrides', object, recordId], (current, a) => ({
    next: a.kind === 'remind' ? (current ?? {}) : { ...(current ?? {}), [a.id]: a.kind === 'send' ? 'SENT' : 'VOIDED' },
    result: undefined,
  }));
