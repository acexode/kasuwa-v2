'use client';

import { ready, type FixtureQuery } from '@/lib/fixture-hook';
import { KB_ANSWER_FIXTURE, KB_HITS_FIXTURE, KB_NO_ANSWER_FIXTURE } from './knowledge-assist.fixtures';

/** `GET /knowledge/search?q&scope&locale&limit` item (service/ports.ts `KbSearchHit`). `scope=internal` includes internal-only articles. */
export type KbSearchHit = { articleId: string; title: string; slug: string | null; summary: string | null; locale: string; score: number; categoryId: string | null };
export type SearchScope = 'internal' | 'public';

/** `POST /knowledge/answer` `{ question, includeInternal }` (service/ports.ts `AnswerResult`). `handoff` is true when no article could answer. */
export type AnswerCitation = { articleId: string; title: string; slug: string | null };
export type AnswerResult = { answer: string; citations: AnswerCitation[]; confidence: 'high' | 'low' | 'none'; handoff: boolean };

export function useKnowledgeSearch(q: string, scope: SearchScope): FixtureQuery<KbSearchHit[]> {
  const needle = q.trim().toLowerCase();
  if (!needle) return ready([]);
  const words = needle.split(/\s+/);
  const hits = KB_HITS_FIXTURE.filter((h) => (scope === 'internal' || h.slug !== null) && words.some((w) => `${h.title} ${h.summary ?? ''}`.toLowerCase().includes(w)));
  return ready(hits);
}

export type KnowledgeAnswerApi = { ask: (question: string, opts: { includeInternal: boolean }) => Promise<AnswerResult> };

export function useKnowledgeAnswer(): KnowledgeAnswerApi {
  return { ask: async (question) => (/refund|payment|charge/i.test(question) ? KB_ANSWER_FIXTURE : KB_NO_ANSWER_FIXTURE) };
}
