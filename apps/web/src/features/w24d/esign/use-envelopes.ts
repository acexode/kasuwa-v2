import { useSampleMutation, useSampleQuery } from '../sample';
import { SAMPLE_AUDIT, SAMPLE_DOWNLOADS, SAMPLE_ENVELOPES } from './envelopes.fixtures';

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

/** GET /esign/envelopes?object=&id= */
export const useEnvelopes = (object: string, recordId: string) =>
  useSampleQuery<EnvelopeDetail[]>(['envelopes', object, recordId], () => ({ populated: SAMPLE_ENVELOPES, empty: [] }));

export const useEnvelopeAudit = (id: string) =>
  useSampleQuery<EnvelopeAuditEvent[]>(['envelope-audit', id], () => ({ populated: SAMPLE_AUDIT[id] ?? SAMPLE_AUDIT['env-1']!.slice(0, 2), empty: [] }));

export const useEnvelopeDownloads = (id: string) =>
  useSampleQuery<EnvelopeDownloads>(['envelope-downloads', id], () => ({ populated: SAMPLE_DOWNLOADS[id] ?? { original: null, signed: null, certificate: null }, empty: { original: null, signed: null, certificate: null } }));

type Action = { id: string; kind: 'send' | 'remind' | 'void'; reason?: string };
/** POST /esign/envelopes/:id/send | /remind | /void { reason } */
export const useEnvelopeAction = (object: string, recordId: string) =>
  useSampleMutation<EnvelopeDetail[], Action>(['envelopes', object, recordId], (current, a) => ({
    next: (current ?? []).map((e) => (e.id !== a.id ? e : a.kind === 'send' ? { ...e, status: 'SENT' as const, sentAt: new Date().toISOString() } : a.kind === 'void' ? { ...e, status: 'VOIDED' as const } : e)),
    result: undefined,
  }));
