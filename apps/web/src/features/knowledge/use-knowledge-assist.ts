'use client';

import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import type { QueryShape } from '@/lib/use-can';

/** `GET /knowledge/search?q&scope&locale&limit` item (service/ports.ts `KbSearchHit`). `scope=internal` includes internal-only articles. */
export type KbSearchHit = { articleId: string; title: string; slug: string | null; summary: string | null; locale: string; score: number; categoryId: string | null };
export type SearchScope = 'internal' | 'public';

/** `POST /knowledge/answer` `{ question, includeInternal }` (service/ports.ts `AnswerResult`). `handoff` is true when no article could answer. */
export type AnswerCitation = { articleId: string; title: string; slug: string | null };
export type AnswerResult = { answer: string; citations: AnswerCitation[]; confidence: 'high' | 'low' | 'none'; handoff: boolean };

export function useKnowledgeSearch(q: string, scope: SearchScope): QueryShape<KbSearchHit[]> {
  const needle = q.trim();
  return useQuery({
    queryKey: qk(getTenant(), 'knowledge', 'assist-search', needle, scope),
    enabled: needle.length > 0,
    queryFn: async () => (await api.get<{ data: KbSearchHit[] }>('/knowledge/search', { query: { q: needle, scope, limit: 8 } })).data,
  });
}

export type KnowledgeAnswerApi = { ask: (question: string, opts: { includeInternal: boolean }) => Promise<AnswerResult> };

export function useKnowledgeAnswer(): KnowledgeAnswerApi {
  return { ask: async (question, opts) => (await api.post<{ data: AnswerResult }>('/knowledge/answer', { question, includeInternal: opts.includeInternal })).data };
}
