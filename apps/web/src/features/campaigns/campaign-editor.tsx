'use client';

import { api } from '@/lib/api';
import type { Filter, ListResponse, RecordRow } from '@/lib/contracts';

/** People are the only audience object for now: a campaign mails each person's primary email. */
export const AUDIENCE_OBJECT = 'person';
const MAX_AUDIENCE = 10000;
const CHUNK = 500;

/** The person ids matching a view's filter (paged, capped). Exported for tests. */
export async function collectPersonIds(filter: Filter | undefined): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.post<ListResponse<RecordRow>>(`/records/${AUDIENCE_OBJECT}/query`, { filter, cursor, limit: 200 });
    ids.push(...page.data.map((r) => r.id));
    cursor = page.pageInfo.hasNextPage ? (page.pageInfo.endCursor ?? undefined) : undefined;
  } while (cursor && ids.length < MAX_AUDIENCE);
  return ids.slice(0, MAX_AUDIENCE);
}

/** Creates a list from a saved view's current matches and returns its id. */
export async function listFromView(name: string, filter: Filter | undefined): Promise<{ listId: string; count: number }> {
  const ids = await collectPersonIds(filter);
  const list = (await api.post<{ data: { id: string } }>('/campaigns/lists', { name })).data;
  for (let i = 0; i < ids.length; i += CHUNK) await api.post(`/campaigns/lists/${list.id}/members`, { personIds: ids.slice(i, i + CHUNK) });
  return { listId: list.id, count: ids.length };
}
