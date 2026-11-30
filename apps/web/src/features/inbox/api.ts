'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, getAccessToken, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

export type Conversation = {
  id: string; subject: string; channel: string; contactAddress: string | null; personId: string | null; personName: string | null; status: 'OPEN' | 'SNOOZED' | 'DONE';
  assigneeId: string | null; assigneeName: string | null; queueId: string | null; queueName: string | null; handledBy: string; priority: string; lastMessageAt: string | null;
  lastMessagePreview: string | null; unreadCount: number; slaBreached: boolean; firstResponseDueAt: string | null; nextResponseDueAt: string | null; windowOpen?: boolean; snoozedUntil: string | null;
};
export type Message = {
  id: string; direction: 'IN' | 'OUT' | 'INTERNAL'; senderType: string; kind: string; body: string | null; status: string; error: string | null; media: { name?: string; filename?: string; fileId?: string }[] | null;
  senderMemberId: string | null; createdAt: string; templateName: string | null;
};
export type Viewer = { memberId: string; name: string; state: 'viewing' | 'typing' };
export type Canned = { id: string; name: string; shortcut: string | null; body: string; shared: boolean };
export type Panel = { person: { id: string; firstName: string | null; lastName: string | null; email: string | null; phone: string | null; jobTitle: string | null; company: { name: string } | null } | null; address: string | null; openDeals: { id: string; name: string; stage: string }[]; otherConversations: Conversation[] };
export type Template = { id: string; channelAccountId: string; name: string; language: string; category: string; status: string; components: unknown };
export type Filter = 'mine' | 'unassigned' | 'mentions' | 'all';
export type StatusTab = 'OPEN' | 'SNOOZED' | 'DONE';

const key = (...parts: unknown[]) => qk(getTenant(), 'inbox', ...parts);

export function useConversations(filter: Filter, status: StatusTab, q: string) {
  return useQuery({
    queryKey: key('list', filter, status, q),
    queryFn: async () => (await api.get<{ data: Conversation[] }>('/inbox/conversations', { query: { filter: filter === 'all' ? undefined : filter, status, q: q || undefined, limit: 100 } })).data,
  });
}

export function useConversation(id: string | null) {
  return useQuery({ queryKey: key('one', id), enabled: !!id, queryFn: async () => (await api.get<{ data: Conversation }>(`/inbox/conversations/${id}`)).data });
}

export function useMessages(id: string | null) {
  return useQuery({ queryKey: key('messages', id), enabled: !!id, queryFn: async () => (await api.get<{ data: Message[] }>(`/inbox/conversations/${id}/messages`)).data });
}

export function usePanel(id: string | null) {
  return useQuery({ queryKey: key('panel', id), enabled: !!id, queryFn: async () => (await api.get<{ data: Panel }>(`/inbox/conversations/${id}/panel`)).data });
}

export function useCanned() {
  return useQuery({ queryKey: key('canned'), queryFn: async () => (await api.get<{ data: Canned[] }>('/inbox/canned')).data });
}

export function useTemplates(channel: string) {
  return useQuery({ queryKey: key('templates', channel), queryFn: async () => (await api.get<{ data: Template[] }>('/channels/templates', { query: { channel } })).data });
}

export function useInboxAction<V, R = unknown>(fn: (v: V) => Promise<R>, opts: { success?: string; onDone?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: key() });
      if (opts.success) notify.success(opts.success);
      opts.onDone?.(r);
    },
    onError: (e) => notify.error(e),
  });
}

export const inboxApi = {
  reply: (id: string, body: { text?: string; template?: { name: string; language?: string; variables: string[] } }) => api.post(`/inbox/conversations/${id}/reply`, body),
  note: (id: string, text: string) => api.post(`/inbox/conversations/${id}/notes`, { text }),
  status: (id: string, status: StatusTab, snoozeUntil?: string) => api.post(`/inbox/conversations/${id}/status`, { status, snoozeUntil }),
  assign: (id: string, to: { memberId?: string | null; queueId?: string | null }) => api.post(`/inbox/conversations/${id}/assign`, to),
  bulk: (ids: string[], action: 'assign' | 'status' | 'priority', extra: Record<string, unknown>) => api.post('/inbox/bulk', { ids, action, ...extra }),
  render: (id: string, cannedId: string) => api.post<{ data: { text: string } }>(`/inbox/conversations/${id}/render`, { cannedId }),
  presence: (id: string, state: 'viewing' | 'typing' | 'left') => api.post<{ data: { viewers: Viewer[] } }>(`/inbox/conversations/${id}/presence`, { state }),
  read: (id: string) => api.post(`/inbox/conversations/${id}/read`, {}),
};

/** Live updates: any inbox event refreshes the lists (debounced); presence events are handed to `onPresence`. */
export function useInboxStream(onPresence?: (conversationId: string, viewers: Viewer[]) => void) {
  const qc = useQueryClient();
  const tenant = getTenant();
  useEffect(() => {
    const token = getAccessToken();
    if (!tenant || !token || typeof EventSource === 'undefined') return;
    const es = new EventSource(`/api/v1/inbox/events/stream?access_token=${encodeURIComponent(token)}&tenant=${encodeURIComponent(tenant)}`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void qc.invalidateQueries({ queryKey: qk(tenant, 'inbox') }), 300);
    };
    for (const t of ['message', 'message.status', 'conversation', 'sla']) es.addEventListener(t, refresh);
    es.addEventListener('presence', (ev) => {
      try {
        const e = JSON.parse((ev as MessageEvent).data as string) as { conversationId: string; data?: { viewers?: Viewer[] } };
        onPresence?.(e.conversationId, e.data?.viewers ?? []);
      } catch { /* malformed frame */ }
    });
    return () => { clearTimeout(timer); es.close(); };
  }, [tenant, qc, onPresence]);
}
