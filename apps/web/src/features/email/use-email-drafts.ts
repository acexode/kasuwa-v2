'use client';

import { ready, useFixtureRows, type FixtureQuery } from '@/lib/fixture-hook';
import { EMAIL_DRAFTS_FIXTURE } from './email-tools.fixtures';

/** The compose payload a draft stores (messaging.controller.ts `composeSchema`, every field optional on a draft). */
export type DraftPayload = { accountId: string; to?: string[]; cc?: string[]; subject?: string; html?: string; scheduleAt?: string };
/** `GET /email-drafts` item (composer.service.ts `listDrafts`, raw column names). Scheduled mails are listed with the drafts. */
export type EmailDraft = { id: string; status: 'draft' | 'scheduled'; payload: DraftPayload; scheduled_at: string | null };

export type EmailDraftsApi = {
  drafts: FixtureQuery<EmailDraft[]>;
  /** `DELETE /email-drafts/:id`. */
  remove: (id: string) => Promise<void>;
};

export function useEmailDrafts(): EmailDraftsApi {
  const [rows, setRows] = useFixtureRows(EMAIL_DRAFTS_FIXTURE);
  return { drafts: ready(rows), remove: async (id) => setRows((r) => r.filter((d) => d.id !== id)) };
}
