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
export type ContactProfile = {
  vip: boolean; customerSince: string | null; dnd: boolean; language: string | null; languageSource: 'field' | 'conversation' | null;
  carrier: string | null; preferredChannel: { channel: string; hour: number | null } | null;
  lifetimeValue: { currency: string; amountMinor: string }[]; paymentTermsDays: number | null;
};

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

// ---- conversation threads, payments, call summaries ----
export type ThreadMessage = { id: string; direction: 'IN' | 'OUT'; speaker: string; body: string; at: string };
export type ConversationThread = { conversationId: string; channel: string; startedAt: string; endedAt: string; counterpart: string | null; messages: ThreadMessage[] };
export type ReceivedPayment = { id: string; amountMinor: string; currency: string; method: string | null; provider: string | null; bank: string | null; reference: string | null; paidAt: string; invoiceNumber: string | null; viaLink: boolean };

export const useConversationThreads = (personId: string, enabled = true) =>
  useQuery({ queryKey: key('threads', personId), enabled, retry: quiet, staleTime: 30_000, queryFn: async () => (await api.get<ItemResponse<ConversationThread[]>>(`/contacts/${personId}/conversations`, { query: { limit: 100 } })).data });

export const usePersonPayments = (personId: string, enabled = true) =>
  useQuery({ queryKey: key('payments', personId), enabled, retry: quiet, staleTime: 30_000, queryFn: async () => (await api.get<ItemResponse<ReceivedPayment[]>>(`/contacts/${personId}/payments`, { query: { limit: 100 } })).data });

/** The AI summary of one call, from its transcript. `null` data means "no transcript or no provider": the call shows no summary. */
export const useCallSummary = (personId: string, callId: string, enabled: boolean) =>
  useQuery({ queryKey: key('call-summary', callId), enabled, retry: false, staleTime: 30 * 60_000, refetchOnWindowFocus: false, queryFn: async () => (await api.post<ItemResponse<{ summary: string[] | null }>>(`/contacts/${personId}/calls/${callId}/summary`)).data.summary });

// ---- next best action ----
export type NextAction = { key: string; rule: 'promise' | 'reply_owed' | 'invoice_overdue'; channel: 'WHATSAPP' | 'SMS' | null; params: Record<string, string | number | null> };

export const useNextAction = (personId: string, enabled = true) =>
  useQuery({ queryKey: key('nba', personId), enabled, retry: quiet, staleTime: 30_000, queryFn: async () => (await api.get<ItemResponse<{ suggestion: NextAction | null; ai: boolean }>>(`/contacts/${personId}/next-best-action`)).data });

export function useDismissNextAction(personId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (k: string) => api.post(`/contacts/${personId}/next-best-action/dismiss`, { key: k }),
    onSuccess: () => qc.setQueryData(key('nba', personId), (old: { ai: boolean } | undefined) => ({ ai: old?.ai ?? false, suggestion: null })),
  });
}

export const draftNextAction = async (personId: string, k: string): Promise<string | null> =>
  (await api.post<ItemResponse<{ text: string | null }>>(`/contacts/${personId}/next-best-action/draft`, { key: k })).data.text;
