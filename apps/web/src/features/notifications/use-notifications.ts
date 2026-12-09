import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';

export type AppNotification = { id: string; type: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string };
export type Channel = 'in_app' | 'web_push' | 'email' | 'whatsapp';
export type Preference = { type: string; channel: Channel; enabled: boolean };

const key = (...p: unknown[]) => qk(getTenant(), 'notifications', ...p);

export function useNotifications(enabled = true) {
  return useQuery({
    queryKey: key('list'),
    enabled,
    refetchInterval: 30_000,
    queryFn: async () => api.get<{ data: AppNotification[]; unreadCount: number }>('/notifications', { query: { limit: 30 } }),
  });
}

/** Mirrors GET /notifications/unread-count ({ data: { count } }). Phase 1 reads the count the list already carries; phase 2 calls the endpoint. */
export type UnreadCount = { data: { count: number } };
export function useUnreadCount(enabled = true) {
  return useQuery({
    queryKey: key('list'),
    enabled,
    refetchInterval: 30_000,
    queryFn: async () => api.get<{ data: AppNotification[]; unreadCount: number }>('/notifications', { query: { limit: 30 } }),
    select: (d): UnreadCount => ({ data: { count: d.unreadCount } }),
  });
}

function useInvalidating<T>(fn: (v: T) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: key() }) });
}

export const useMarkRead = () => useInvalidating((ids: string[]) => api.post('/notifications/read', { ids }));
export const useMarkAllRead = () => useInvalidating(() => api.post('/notifications/read-all'));

export function usePreferences() {
  return useQuery({
    queryKey: key('preferences'),
    queryFn: async () => (await api.get<ItemResponse<Preference[]>>('/notifications/preferences')).data,
  });
}
export const useSetPreference = () => useInvalidating((p: Preference) => api.put('/notifications/preferences', p));

/** While a tab is visible, tell the API so web push is suppressed for this member (the app itself notifies). */
export function usePresenceHeartbeat(enabled: boolean, intervalMs = 20_000) {
  useEffect(() => {
    if (!enabled) return;
    const beat = () => {
      if (document.visibilityState === 'visible') void api.post('/notifications/presence').catch(() => undefined);
    };
    beat();
    const t = setInterval(beat, intervalMs);
    document.addEventListener('visibilitychange', beat);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', beat);
    };
  }, [enabled, intervalMs]);
}
