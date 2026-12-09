import { useSampleMutation, useSampleQuery } from '../sample';
import { SAMPLE_OWNERS, SAMPLE_TRANSFERS } from './owner-transfers.fixtures';

/** Mirrors GET /data-quality/transfers -> { data: TransferLog[] } (latest 100, REVENUE_ADMIN). performedBy is a member id in the API; phase 2 resolves the name. */
export type TransferLog = { id: string; object: string; ownerField: string; fromOwnerId: string | null; toOwnerId: string; matched: number; transferred: number; dryRun: boolean; performedBy: string; createdAt: string };
/** Mirrors POST /data-quality/transfer { object, fromOwnerId, toOwnerId, dryRun } -> { data: { matched, transferred, failed, dryRun, capped, logId } }. */
export type TransferResult = { matched: number; transferred: number; failed: { id: string; error: string }[]; dryRun: boolean; capped: boolean; logId: string };
export type TransferInput = { object: string; fromOwnerId: string | null; toOwnerId: string; dryRun: boolean };
/** Active members the owner pickers offer (GET /members in phase 2). */
export type OwnerOption = { id: string; name: string };

export const useOwnerOptions = () => useSampleQuery<OwnerOption[]>(['owner-options'], () => ({ populated: SAMPLE_OWNERS, empty: [] }));
export const useTransfers = () => useSampleQuery<TransferLog[]>(['owner-transfers'], () => ({ populated: SAMPLE_TRANSFERS, empty: [] }));

export const useRunTransfer = () => useSampleMutation<TransferLog[], TransferInput, TransferResult>(['owner-transfers'], (current, i) => {
  const matched = i.object === 'lead' ? 24 : i.object === 'company' ? 30 : 41;
  const log: TransferLog = { id: `tl-${Date.now()}`, object: i.object, ownerField: 'ownerId', fromOwnerId: i.fromOwnerId, toOwnerId: i.toOwnerId, matched, transferred: i.dryRun ? 0 : matched, dryRun: i.dryRun, performedBy: 'Demo Admin', createdAt: new Date().toISOString() };
  return { next: [log, ...(current ?? [])], result: { matched, transferred: log.transferred, failed: [], dryRun: i.dryRun, capped: false, logId: log.id } };
});
