import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

export type ConsentSubject = { kind: 'person' | 'lead'; id: string } | { kind: 'point'; address: string };

/** Rows of GET /consent/people/:id, /consent/leads/:id and /consent/contact-points?address= (standing = the latest row per purpose and channel). */
export type ConsentStanding = { purpose: string; channel: string; status: string; lawfulBasis: string; since: string; expiresAt: string | null; subjectType?: string };
export type ConsentLedgerRow = { id: string; purpose: string; channel: string; status: string; source: string | null; textVersion: string | null; ipAddress: string | null; createdAt: string; subjectType?: string };
export type ProcessingBasis = { id: string; purpose: string; lawfulBasis: string; noticeVersion: string | null; source: string | null; recordedAt: string };
export type ConsentSubjectData = { standing: ConsentStanding[]; ledger: ConsentLedgerRow[]; processing: ProcessingBasis[] };

const keyOf = (s: ConsentSubject) => qk(getTenant(), 'consent', s.kind, s.kind === 'point' ? s.address : s.id);

const base = (s: ConsentSubject) => (s.kind === 'person' ? `/consent/people/${s.id}` : s.kind === 'lead' ? `/consent/leads/${s.id}` : '/consent/contact-points');

/**
 * By subject:
 *  person -> GET /consent/people/:personId (read on `person` and `consentRecord`)
 *  lead   -> GET /consent/leads/:leadId (read on `lead` and `consentRecord`)
 *  point  -> GET /consent/contact-points?address= (read on `consentRecord`)
 */
export function useConsentSubject(subject: ConsentSubject, enabled = true) {
  return useQuery({
    queryKey: keyOf(subject),
    enabled,
    queryFn: async (): Promise<ConsentSubjectData> => {
      const r = (await api.get<{ data: Partial<ConsentSubjectData> }>(base(subject), subject.kind === 'point' ? { query: { address: subject.address } } : undefined)).data;
      return { standing: r.standing ?? [], ledger: r.ledger ?? [], processing: r.processing ?? [] };
    },
  });
}

/**
 * Grant, withdraw and processing basis:
 *  person -> POST /consent/people/:id/grant|withdraw|processing
 *  lead   -> POST /consent/leads/:id/grant|withdraw|processing (update on `lead`)
 *  point  -> POST /consent/contact-points/grant|withdraw { address, ... } (create on `consentRecord`)
 */
export function useConsentActions(subject: ConsentSubject) {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: keyOf(subject) });
  const path = (verb: 'grant' | 'withdraw') => (subject.kind === 'point' ? `/consent/contact-points/${verb}` : `${base(subject)}/${verb}`);
  const extra = subject.kind === 'point' ? { address: subject.address } : {};
  const grant = useMutation({
    mutationFn: async (v: { channel: string; purpose: string }) => api.post(path('grant'), { ...v, ...extra, source: 'agent' }),
    onSuccess: done,
    onError: (e) => notify.error(e),
  });
  const withdraw = useMutation({
    mutationFn: async (v: { channel: string; purpose: string }) => api.post(path('withdraw'), { ...v, ...extra, source: 'agent' }),
    onSuccess: done,
    onError: (e) => notify.error(e),
  });
  const processing = useMutation({
    mutationFn: async (v: { lawfulBasis: string; purpose: string; noticeVersion?: string }) => {
      if (subject.kind === 'point') throw new Error('A processing basis belongs to a contact or a lead');
      return api.post(`${base(subject)}/processing`, { ...v, source: 'agent' });
    },
    onSuccess: done,
    onError: (e) => notify.error(e),
  });
  return { grant, withdraw, processing };
}
