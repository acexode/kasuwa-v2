import type { KbStatus } from '../service/standard-objects';

/** Review flow: draft -> in_review -> published, with rejection back to draft and archive/restore. */
export type KbAction = 'submit' | 'approve' | 'reject' | 'archive' | 'restore' | 'edit_published';

const TABLE: Record<KbAction, Partial<Record<KbStatus, KbStatus>>> = {
  submit: { draft: 'in_review' },
  approve: { in_review: 'published' },
  reject: { in_review: 'draft' },
  archive: { published: 'archived', draft: 'archived' },
  restore: { archived: 'draft' },
  // Editing live content pulls it out of the public KB until it is reviewed again.
  edit_published: { published: 'draft' },
};

export function nextStatus(from: KbStatus, action: KbAction): KbStatus | null {
  return TABLE[action][from] ?? null;
}

/** The author cannot approve their own article unless the tenant has no other reviewer (admins pass `force`). */
export function canApprove(authorMemberId: string | null, approverMemberId: string | null, force = false): boolean {
  if (force) return true;
  return !authorMemberId || !approverMemberId || authorMemberId !== approverMemberId;
}

export const ACTION_FOR_TARGET: Record<string, KbAction | undefined> = { in_review: 'submit', published: 'approve', archived: 'archive' };
