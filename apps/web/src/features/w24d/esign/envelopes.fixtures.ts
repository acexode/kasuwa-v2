// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { EnvelopeAuditEvent, EnvelopeDetail, EnvelopeDownloads, EnvelopeSigner } from './use-envelopes';

const base = { subject: null, message: null, target: null, sourceFileId: 'file-1', signedFileId: null, certificateFileId: null, documentHash: 'b7d1', signedHash: null, signingOrder: 'SEQUENTIAL', requireOtp: true, isProposal: false, completedAt: null, expiresAt: '2026-12-31T23:59:00Z' };

export const SAMPLE_ENVELOPES: EnvelopeDetail[] = [
  {
    ...base, id: 'env-1', name: 'Distribution agreement - Okafor and Sons', status: 'IN_PROGRESS', sentAt: '2026-12-03T09:15:00Z', createdAt: '2026-12-03T09:10:00Z', fields: [],
    signers: [
      { id: 's1', name: 'Chinedu Okafor', email: 'chinedu@okaforsons.example', role: 'signer', order: 1, status: 'SIGNED', signedAt: '2026-12-04T11:02:00Z', firstViewedAt: '2026-12-03T10:40:00Z', lastViewedAt: '2026-12-04T11:00:00Z', viewCount: 4, viewSeconds: 412, declinedAt: null, declineReason: null },
      { id: 's2', name: 'Amina Bello', email: 'amina.bello@okaforsons.example', role: 'witness', order: 2, status: 'SENT', signedAt: null, firstViewedAt: '2026-12-05T08:10:00Z', lastViewedAt: '2026-12-05T08:12:00Z', viewCount: 1, viewSeconds: 96, declinedAt: null, declineReason: null },
    ],
  },
  {
    ...base, id: 'env-2', name: 'Supply proposal - Ibrahim Musa Stores', status: 'DRAFT', sentAt: null, createdAt: '2026-12-07T16:30:00Z', fields: [], isProposal: true,
    signers: [{ id: 's3', name: 'Ibrahim Musa', email: 'ibrahim@musastores.example', role: 'signer', order: 1, status: 'PENDING', signedAt: null, firstViewedAt: null, lastViewedAt: null, viewCount: 0, viewSeconds: 0, declinedAt: null, declineReason: null }],
  },
  {
    ...base, id: 'env-3', name: 'NDA - Eko Fresh Foods', status: 'COMPLETED', sentAt: '2026-11-20T10:00:00Z', completedAt: '2026-11-21T14:20:00Z', createdAt: '2026-11-20T09:55:00Z', signedFileId: 'file-9', certificateFileId: 'file-10', fields: [],
    signers: [{ id: 's4', name: 'Bisi Adeyemi', email: 'bisi@ekofresh.example', role: 'signer', order: 1, status: 'SIGNED', signedAt: '2026-11-21T14:20:00Z', firstViewedAt: '2026-11-21T14:05:00Z', lastViewedAt: '2026-11-21T14:20:00Z', viewCount: 2, viewSeconds: 255, declinedAt: null, declineReason: null }],
  },
];

export const SAMPLE_AUDIT: Record<string, EnvelopeAuditEvent[]> = {
  'env-1': [
    { type: 'created', signerId: null, ip: null, detail: null, prevHash: null, hash: 'a1', at: '2026-12-03T09:10:00Z' },
    { type: 'sent', signerId: null, ip: null, detail: { signers: ['chinedu@okaforsons.example'] }, prevHash: 'a1', hash: 'a2', at: '2026-12-03T09:15:00Z' },
    { type: 'viewed', signerId: 's1', ip: '102.89.34.17', detail: null, prevHash: 'a2', hash: 'a3', at: '2026-12-03T10:40:00Z' },
    { type: 'otp_verified', signerId: 's1', ip: '102.89.34.17', detail: null, prevHash: 'a3', hash: 'a4', at: '2026-12-04T10:58:00Z' },
    { type: 'signed', signerId: 's1', ip: '102.89.34.17', detail: null, prevHash: 'a4', hash: 'a5', at: '2026-12-04T11:02:00Z' },
    { type: 'viewed', signerId: 's2', ip: '197.210.55.8', detail: null, prevHash: 'a5', hash: 'a6', at: '2026-12-05T08:10:00Z' },
  ],
};

export const SAMPLE_DOWNLOADS: Record<string, EnvelopeDownloads> = {
  'env-1': { original: 'https://files.example.invalid/original.pdf', signed: null, certificate: null },
  'env-3': { original: 'https://files.example.invalid/nda.pdf', signed: 'https://files.example.invalid/nda-signed.pdf', certificate: 'https://files.example.invalid/nda-certificate.pdf' },
};

/** Signers per envelope id (the list route does not return them). */
export const SAMPLE_SIGNERS: Record<string, EnvelopeSigner[]> = Object.fromEntries(SAMPLE_ENVELOPES.map((e) => [e.id, e.signers]));
