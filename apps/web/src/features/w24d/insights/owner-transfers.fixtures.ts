// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { TransferLog, OwnerOption } from './use-owner-transfers';

export const SAMPLE_OWNERS: OwnerOption[] = [
  { id: 'm-ngozi', name: 'Ngozi Eze' }, { id: 'm-tunde', name: 'Tunde Bakare' }, { id: 'm-fatima', name: 'Fatima Abdullahi' }, { id: 'm-emeka', name: 'Emeka Nwosu' },
];

export const SAMPLE_TRANSFERS: TransferLog[] = [
  { id: 'tl-1', object: 'lead', ownerField: 'ownerId', fromOwnerId: 'm-emeka', toOwnerId: 'm-ngozi', matched: 38, transferred: 38, dryRun: false, performedBy: 'Demo Admin', createdAt: '2026-12-02T09:30:00Z' },
  { id: 'tl-2', object: 'company', ownerField: 'ownerId', fromOwnerId: 'm-tunde', toOwnerId: 'm-fatima', matched: 112, transferred: 0, dryRun: true, performedBy: 'Demo Admin', createdAt: '2026-11-27T15:05:00Z' },
  { id: 'tl-3', object: 'opportunity', ownerField: 'ownerId', fromOwnerId: 'm-tunde', toOwnerId: 'm-fatima', matched: 27, transferred: 27, dryRun: false, performedBy: 'Demo Admin', createdAt: '2026-11-27T15:12:00Z' },
];
