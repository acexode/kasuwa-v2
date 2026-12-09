import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '../w24c/fixture-data';
import { consentSubjectFixture, type ConsentSubject, type ConsentSubjectData } from './consent-subject.fixtures';

export type { ConsentSubject, ConsentSubjectData, ConsentStanding, ConsentLedgerRow, ProcessingBasis } from './consent-subject.fixtures';

const keyOf = (s: ConsentSubject) => ['consent-subject', s.kind, s.kind === 'point' ? s.address : s.id];

/**
 * Phase 2, by subject:
 *  person -> GET /consent/people/:personId; grant/withdraw POST /consent/people/:id/grant|withdraw; processing POST /consent/people/:id/processing
 *  lead   -> GET /consent/leads/:leadId; POST /consent/leads/:id/grant|withdraw|processing (update on `lead`)
 *  point  -> GET /consent/contact-points?address=; POST /consent/contact-points/grant|withdraw { address, purpose, channel, source } (create on `consentRecord`)
 */
export function useConsentSubject(subject: ConsentSubject, enabled = true) {
  return useFixtureQuery(keyOf(subject), (v) => consentSubjectFixture(v, subject), enabled);
}

export function useConsentActions(subject: ConsentSubject) {
  const write = useFixtureWriter<ConsentSubjectData>(keyOf(subject));
  const record = (status: 'GRANTED' | 'WITHDRAWN') => (d: ConsentSubjectData, v: { channel: string; purpose: string }): ConsentSubjectData => {
    const now = new Date().toISOString();
    const row = { id: `new-${d.ledger.length + 1}`, purpose: v.purpose, channel: v.channel, status, source: 'agent', textVersion: null, ipAddress: null, createdAt: now };
    const standing = d.standing.filter((s) => !(s.purpose === v.purpose && s.channel === v.channel));
    return { ...d, ledger: [row, ...d.ledger], standing: [{ purpose: v.purpose, channel: v.channel, status, lawfulBasis: 'CONSENT', since: now, expiresAt: null }, ...standing] };
  };
  const grant = useMutation({ mutationFn: async (v: { channel: string; purpose: string }) => v, onSuccess: (v) => write((d) => record('GRANTED')(d, v)), onError: (e) => notify.error(e) });
  const withdraw = useMutation({ mutationFn: async (v: { channel: string; purpose: string }) => v, onSuccess: (v) => write((d) => record('WITHDRAWN')(d, v)), onError: (e) => notify.error(e) });
  const processing = useMutation({
    mutationFn: async (v: { lawfulBasis: string; purpose: string; noticeVersion?: string }) => v,
    onSuccess: (v) => write((d) => ({ ...d, processing: [{ id: `pb-${d.processing.length + 1}`, purpose: v.purpose, lawfulBasis: v.lawfulBasis, noticeVersion: v.noticeVersion ?? null, source: 'agent', recordedAt: new Date().toISOString() }, ...d.processing] })),
    onError: (e) => notify.error(e),
  });
  return { grant, withdraw, processing };
}
