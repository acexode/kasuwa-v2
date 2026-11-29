'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';

/** A 403 or 404 means "not for you" or "not there": the card or chip simply stays out of the page. */
const quiet = (failureCount: number, e: unknown) => !(e instanceof ApiError && [401, 403, 404].includes(e.status)) && failureCount < 1;
const key = (...p: unknown[]) => qk(getTenant(), 'contact360', ...p);

// ---- follow ----
export type FollowStatus = { following: boolean; followers: number };

export function useFollow(object: string, id: string) {
  const qc = useQueryClient();
  const k = key('follow', object, id);
  const status = useQuery({ queryKey: k, retry: quiet, queryFn: async () => (await api.get<ItemResponse<FollowStatus>>(`/records/${object}/${id}/follow`)).data });
  const toggle = useMutation({
    mutationFn: async (follow: boolean) => (follow ? await api.put<ItemResponse<FollowStatus>>(`/records/${object}/${id}/follow`) : await api.delete<ItemResponse<FollowStatus>>(`/records/${object}/${id}/follow`)).data,
    onSuccess: (data) => qc.setQueryData(k, data),
  });
  return { status, toggle };
}

// ---- header facts ----
export type ContactProfile = { vip: boolean; customerSince: string | null; dnd: boolean; language: string | null };

export const useContactProfile = (personId: string, enabled = true) =>
  useQuery({ queryKey: key('profile', personId), enabled, retry: quiet, staleTime: 60_000, queryFn: async () => (await api.get<ItemResponse<ContactProfile>>(`/contacts/${personId}/profile`)).data });

// ---- consent ledger ----
export type LedgerEntry = {
  id: string; channel: string; purpose: string; status: string; source: string | null; createdAt: string; grantedAt: string | null; withdrawnAt: string | null; expiresAt: string | null;
};
export type ConsentStanding = { channel: string; purpose: string; status: string; since: string };
export type ConsentOfPerson = { standing: ConsentStanding[]; ledger: LedgerEntry[] };

export const useConsentOfPerson = (personId: string, enabled = true) =>
  useQuery({ queryKey: key('consent', personId), enabled, retry: quiet, staleTime: 30_000, queryFn: async () => (await api.get<ItemResponse<ConsentOfPerson>>(`/consent/people/${personId}`)).data });

// ---- calls with recordings ----
export type CallBrief = { id: string; direction: string; status: string; startedAt: string | null; durationSeconds: number | null; hasRecording: boolean };

export const useCallBriefs = (object: string, id: string, enabled: boolean) =>
  useQuery({ queryKey: key('calls', object, id), enabled, retry: quiet, staleTime: 30_000, queryFn: async () => (await api.get<ItemResponse<CallBrief[]>>(`/telephony/history/${object}/${id}`, { query: { limit: 100 } })).data });

// ---- AI ----
export type Sentiment = 'positive' | 'neutral' | 'negative';
export type SentimentResult = { items: { at: string; kind: string; label: Sentiment }[]; note: string | null };

/** The summary and the sentiment are generated on demand, once per half hour per record, and never when no provider is set up. */
export function useAiSummary(object: string, id: string, enabled: boolean) {
  return useQuery({
    queryKey: key('ai-summary', object, id), enabled, retry: false, staleTime: 30 * 60_000, refetchOnWindowFocus: false,
    queryFn: async () => (await api.post<ItemResponse<{ summary: string }>>('/ai/summarise', { object, id })).data,
  });
}

export function useAiSentiment(object: string, id: string, enabled: boolean) {
  return useQuery({
    queryKey: key('ai-sentiment', object, id), enabled, retry: false, staleTime: 30 * 60_000, refetchOnWindowFocus: false,
    queryFn: async () => (await api.post<ItemResponse<SentimentResult>>('/ai/sentiment', { object, id })).data,
  });
}
