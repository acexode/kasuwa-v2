'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** Shapes and queries the Channels settings pages share. All keys sit under [tenant, 'channels'] so one invalidation refreshes them. */
export type Account = { id: string; kind: string; provider: string; name: string; identifier: string | null; displayPhone?: string | null; status: string; qualityRating: string | null; webhookUrl: string; credentialKeys: string[]; config?: Record<string, unknown> };
export type Provider = { kind: string; provider: string };
export type Template = { id: string; channelAccountId: string; name: string; language: string; category: string; status: string; submitted?: boolean; submittedAt?: string | null; reason?: string | null };
export type ChannelStatus = 'active' | 'pending' | 'disabled' | 'failed';
export type ChannelOverview = { channel: string; status: ChannelStatus | 'not_configured'; href: string; items: { id: string; name: string; detail: string | null; status: ChannelStatus }[] };
export type Summary = { reachable: number; sentThisMonth: Record<string, number>; lastInbound: Record<string, string> };
export type SendingHealth = { sent: number; deliveredPct: number | null; bouncedPct: number | null; complainedPct: number | null; bounceLimitPct: number; complaintLimitPct: number };

export const useChannelsKey = () => qk(getTenant(), 'channels');

const get = async <T,>(path: string, query?: Record<string, string>) => (await api.get<{ data: T }>(path, query ? { query } : undefined)).data;

export const useAccounts = () => { const key = useChannelsKey(); return useQuery({ queryKey: [...key, 'accounts'], queryFn: () => get<Account[]>('/channels/accounts') }); };
export const useProviders = () => { const key = useChannelsKey(); return useQuery({ queryKey: [...key, 'providers'], queryFn: () => get<Provider[]>('/channels/providers') }); };
export const useTemplates = () => { const key = useChannelsKey(); return useQuery({ queryKey: [...key, 'templates'], queryFn: () => get<Template[]>('/channels/templates') }); };
export const useOverview = () => { const key = useChannelsKey(); return useQuery({ queryKey: [...key, 'overview'], queryFn: () => get<ChannelOverview[]>('/channels/overview') }); };
export const useSummary = () => { const key = useChannelsKey(); return useQuery({ queryKey: [...key, 'summary'], queryFn: () => get<Summary>('/channels/summary') }); };
export const useSendingHealth = () => { const key = useChannelsKey(); return useQuery({ queryKey: [...key, 'sending-health'], queryFn: () => get<SendingHealth>('/campaigns/sending-health') }); };

/** Mutation that refreshes every channels query and toasts failures. */
export function useChannelAction<V, R = unknown>(fn: (v: V) => Promise<R>, opts: { success?: string | ((r: R) => string); onDone?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  const key = useChannelsKey();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: key });
      if (opts.success) notify.success(typeof opts.success === 'function' ? opts.success(r) : opts.success);
      opts.onDone?.(r);
    },
    onError: (e) => { notify.error(e); void qc.invalidateQueries({ queryKey: key }); },
  });
}

export const kindOf = (k: string) => k.toUpperCase();
/** Channel account status as the cards show it. */
export const accountTone = (a: Pick<Account, 'status'>): 'ok' | 'off' => (a.status === 'ACTIVE' ? 'ok' : 'off');
