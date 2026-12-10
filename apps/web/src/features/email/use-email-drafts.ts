'use client';

import { api } from '@/lib/api';
import type { QueryShape } from '@/lib/use-can';
import { useQuietAction } from '@/lib/use-quiet-action';
import { useList } from './hooks';

/** The compose payload a draft stores (messaging.controller.ts `composeSchema`, every field optional on a draft). */
export type DraftPayload = { accountId: string; to?: string[]; cc?: string[]; subject?: string; html?: string; scheduleAt?: string };
/** `GET /email-drafts` item (composer.service.ts `listDrafts`, raw column names). Scheduled mails are listed with the drafts. */
export type EmailDraft = { id: string; status: 'draft' | 'scheduled'; payload: DraftPayload; scheduled_at: string | null };

export type EmailDraftsApi = {
  drafts: QueryShape<EmailDraft[]>;
  /** `DELETE /email-drafts/:id` (own drafts only). */
  remove: (id: string) => Promise<void>;
};

export function useEmailDrafts(): EmailDraftsApi {
  const drafts = useList<EmailDraft>('/email-drafts');
  const del = useQuietAction((id: string) => api.delete('/email-drafts/' + id), 'mail');
  return { drafts, remove: async (id) => { await del.mutateAsync(id); } };
}
