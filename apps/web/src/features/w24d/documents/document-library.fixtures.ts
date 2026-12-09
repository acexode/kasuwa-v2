// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { LibraryFolder, LibraryItem } from './use-document-library';

export const SAMPLE_FOLDERS: LibraryFolder[] = [
  { id: 'fo-contracts', parentId: null, name: 'Contracts', createdAt: '2026-10-02T09:00:00Z' },
  { id: 'fo-proposals', parentId: null, name: 'Proposals', createdAt: '2026-10-02T09:01:00Z' },
  { id: 'fo-proposals-lagos', parentId: 'fo-proposals', name: 'Lagos accounts', createdAt: '2026-10-09T11:20:00Z' },
  { id: 'fo-compliance', parentId: null, name: 'Compliance and KYB', createdAt: '2026-10-14T14:00:00Z' },
];

export const SAMPLE_ITEMS: LibraryItem[] = [
  { id: 'it-1', folderId: 'fo-proposals', fileId: 'file-1', name: 'Supply proposal - Okafor and Sons.pdf', kind: 'GENERATED', mimeType: 'application/pdf', size: 184_320, templateId: 't1', sha256: null, createdAt: '2026-12-01T10:12:00Z', links: [] },
  { id: 'it-2', folderId: 'fo-proposals', fileId: 'file-2', name: 'Price list Q1 2027.xlsx', kind: 'UPLOAD', mimeType: 'application/vnd.ms-excel', size: 92_160, templateId: null, sha256: null, createdAt: '2026-11-24T08:40:00Z', links: [] },
  { id: 'it-3', folderId: 'fo-contracts', fileId: 'file-3', name: 'Distribution agreement (signed).pdf', kind: 'SIGNED', mimeType: 'application/pdf', size: 402_944, templateId: null, sha256: null, createdAt: '2026-11-18T15:05:00Z', links: [{ object: 'company', id: 'sample-linked' }] },
  { id: 'it-4', folderId: 'fo-contracts', fileId: 'file-4', name: 'NDA template.docx', kind: 'UPLOAD', mimeType: 'application/msword', size: 31_744, templateId: null, sha256: null, createdAt: '2026-10-30T13:22:00Z', links: [] },
  { id: 'it-5', folderId: 'fo-compliance', fileId: 'file-5', name: 'CAC certificate - Okafor and Sons.pdf', kind: 'UPLOAD', mimeType: 'application/pdf', size: 256_000, templateId: null, sha256: null, createdAt: '2026-10-15T09:30:00Z', links: [] },
];
