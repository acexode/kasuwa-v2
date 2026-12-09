'use client';

import { fixtureId, ready, useFixtureRows, type FixtureQuery } from '@/lib/fixture-hook';
import { EMAIL_SNIPPETS_FIXTURE } from './email-tools.fixtures';

/** `GET /email-snippets` item (templates.service.ts). `owner_member_id` is null for a snippet shared with the workspace. */
export type EmailSnippet = { id: string; shortcut: string; body_html: string; owner_member_id: string | null };

export type EmailSnippetsApi = {
  snippets: FixtureQuery<EmailSnippet[]>;
  /** `POST /email-snippets` `{ shortcut, bodyHtml, shared }`. */
  create: (input: { shortcut: string; bodyHtml: string; shared: boolean }) => Promise<EmailSnippet>;
};

export function useEmailSnippets(): EmailSnippetsApi {
  const [rows, setRows] = useFixtureRows(EMAIL_SNIPPETS_FIXTURE);
  return {
    snippets: ready(rows),
    create: async ({ shortcut, bodyHtml, shared }) => {
      const row: EmailSnippet = { id: fixtureId('sn'), shortcut, body_html: bodyHtml, owner_member_id: shared ? null : 'm-me' };
      setRows((r) => [...r, row].sort((a, b) => a.shortcut.localeCompare(b.shortcut)));
      return row;
    },
  };
}
