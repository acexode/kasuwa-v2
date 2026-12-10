'use client';

import { api } from '@/lib/api';
import type { QueryShape } from '@/lib/use-can';
import { useQuietAction } from '@/lib/use-quiet-action';
import { useList } from './hooks';

/** `GET /email-snippets` item (templates.service.ts). `owner_member_id` is null for a snippet shared with the workspace. */
export type EmailSnippet = { id: string; shortcut: string; body_html: string; owner_member_id: string | null };

export type EmailSnippetsApi = {
  snippets: QueryShape<EmailSnippet[]>;
  /** `POST /email-snippets` `{ shortcut, bodyHtml, shared }`. */
  create: (input: { shortcut: string; bodyHtml: string; shared: boolean }) => Promise<EmailSnippet>;
};

export function useEmailSnippets(): EmailSnippetsApi {
  const snippets = useList<EmailSnippet>('/email-snippets');
  const create = useQuietAction((i: { shortcut: string; bodyHtml: string; shared: boolean }) => api.post<{ data: EmailSnippet }>('/email-snippets', i).then((r) => r.data), 'mail');
  return { snippets, create: (i) => create.mutateAsync(i) };
}
