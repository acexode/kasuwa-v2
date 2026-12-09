// W24-C phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../w24c/fixture-data';

export type ConsentSubject = { kind: 'person' | 'lead'; id: string } | { kind: 'point'; address: string };

/** Rows of GET /consent/people/:id, /consent/leads/:id and /consent/contact-points?address= (standing = the latest row per purpose and channel). */
export type ConsentStanding = { purpose: string; channel: string; status: string; lawfulBasis: string; since: string; expiresAt: string | null; subjectType?: string };
export type ConsentLedgerRow = { id: string; purpose: string; channel: string; status: string; source: string | null; textVersion: string | null; ipAddress: string | null; createdAt: string; subjectType?: string };
export type ProcessingBasis = { id: string; purpose: string; lawfulBasis: string; noticeVersion: string | null; source: string | null; recordedAt: string };
export type ConsentSubjectData = { standing: ConsentStanding[]; ledger: ConsentLedgerRow[]; processing: ProcessingBasis[] };

const at = (d: number) => new Date(Date.UTC(2026, 11, 9 - d, 10, 30)).toISOString();

export const consentSubjectFixture = (v: FixtureVariant, s: ConsentSubject): ConsentSubjectData => {
  if (v === 'empty') return { standing: [], ledger: [], processing: [] };
  if (s.kind === 'point') {
    return {
      standing: [{ purpose: 'marketing', channel: 'WHATSAPP', status: 'WITHDRAWN', lawfulBasis: 'CONSENT', since: at(4), expiresAt: null }],
      ledger: [
        { id: 'l-2', purpose: 'marketing', channel: 'WHATSAPP', status: 'WITHDRAWN', source: 'agent', textVersion: null, ipAddress: null, createdAt: at(4) },
        { id: 'l-1', purpose: 'marketing', channel: 'WHATSAPP', status: 'GRANTED', source: 'web form', textVersion: 'v3', ipAddress: '102.89.23.4', createdAt: at(120) },
      ],
      processing: [],
    };
  }
  return {
    standing: [
      { purpose: 'marketing', channel: 'EMAIL', status: 'GRANTED', lawfulBasis: 'CONSENT', since: at(32), expiresAt: null },
      { purpose: 'marketing', channel: 'WHATSAPP', status: 'GRANTED', lawfulBasis: 'CONSENT', since: at(9), expiresAt: null },
      { purpose: 'marketing', channel: 'SMS', status: 'WITHDRAWN', lawfulBasis: 'CONSENT', since: at(2), expiresAt: null },
    ],
    ledger: [
      { id: 'l-3', purpose: 'marketing', channel: 'SMS', status: 'WITHDRAWN', source: 'STOP reply', textVersion: null, ipAddress: null, createdAt: at(2) },
      { id: 'l-2', purpose: 'marketing', channel: 'WHATSAPP', status: 'GRANTED', source: 'agent', textVersion: null, ipAddress: null, createdAt: at(9) },
      { id: 'l-1', purpose: 'marketing', channel: 'EMAIL', status: 'GRANTED', source: 'web form', textVersion: 'v3', ipAddress: '102.89.23.4', createdAt: at(32) },
    ],
    processing: [{ id: 'pb-1', purpose: 'marketing', lawfulBasis: 'CONSENT', noticeVersion: 'v3', source: 'web form', recordedAt: at(32) }],
  };
};
