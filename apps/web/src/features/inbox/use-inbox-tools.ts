'use client';

import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import type { QueryShape } from '@/lib/use-can';
import { useQuietAction } from '@/lib/use-quiet-action';

/** A contact the agent can link a conversation to (`GET /records/person?search=`). */
export type PersonHit = { id: string; name: string; email: string | null; phone: string | null; company: string | null };

/**
 * `GET /routing/me` (routing.service.ts `profile`): the signed-in agent's presence, skills and per-channel limits, plus the
 * conversations they hold now (`openConversations`, split by channel in `openByChannel`).
 */
export type RoutingMe = {
  memberId: string; presence: 'ONLINE' | 'AWAY' | 'OFFLINE'; skills: string[]; capacity: Record<string, number>; presenceAt: string | null;
  openConversations: number; openByChannel: Record<string, number>;
};

/** `POST /routing/pull` answers the claimed conversation (inbox `Conversation`) or `null` when nothing suitable is waiting. */
export type PulledConversation = { id: string; subject: string; channel: string; contactAddress: string | null } | null;

type PersonRow = { id: string; name: { firstName?: string | null; lastName?: string | null } | null; emails: { primaryEmail?: string | null } | null; phones: { primaryPhoneNumber?: string | null } | null; companyId: string | null };

export function usePersonSearch(q: string): QueryShape<PersonHit[]> {
  const needle = q.trim();
  return useQuery({
    queryKey: qk(getTenant(), 'inbox', 'person-search', needle),
    enabled: needle.length >= 2,
    queryFn: async (): Promise<PersonHit[]> => {
      const people = (await api.get<{ data: PersonRow[] }>('/records/person', { query: { search: needle, limit: 8 } })).data;
      const ids = [...new Set(people.map((p) => p.companyId).filter((x): x is string => !!x))];
      const names = new Map<string, string>();
      if (ids.length) {
        const cs = (await api.post<{ data: { id: string; name: string }[] }>('/records/company/query', { filter: { id: { in: ids } }, limit: ids.length })).data;
        for (const c of cs) names.set(c.id, c.name);
      }
      return people.map((p) => ({
        id: p.id, name: [p.name?.firstName, p.name?.lastName].filter(Boolean).join(' '), email: p.emails?.primaryEmail || null, phone: p.phones?.primaryPhoneNumber || null,
        company: p.companyId ? names.get(p.companyId) ?? null : null,
      }));
    },
  });
}

export type ConversationContactApi = {
  /** `POST /inbox/conversations/:id/create-contact` `{ firstName, lastName }`: also links the new person. */
  create: (input: { firstName: string; lastName?: string }) => Promise<{ personId: string }>;
  /** `POST /inbox/conversations/:id/contact` `{ personId }`. */
  link: (personId: string) => Promise<void>;
};

export function useConversationContact(conversationId: string): ConversationContactApi {
  const create = useQuietAction((i: { firstName: string; lastName?: string }) => api.post<{ data: { personId: string } }>(`/inbox/conversations/${conversationId}/create-contact`, i).then((r) => r.data), 'inbox');
  const link = useQuietAction((personId: string) => api.post(`/inbox/conversations/${conversationId}/contact`, { personId }), 'inbox');
  return { create: (i) => create.mutateAsync(i), link: async (id) => { await link.mutateAsync(id); } };
}

export type RoutingApi = {
  me: QueryShape<RoutingMe>;
  /** `POST /routing/pull[?queueId]`. The API answers 400 unless the agent is ONLINE. */
  pull: (queueId?: string) => Promise<PulledConversation>;
};

export function useRouting(): RoutingApi {
  const me = useQuery({ queryKey: qk(getTenant(), 'inbox', 'routing-me'), queryFn: async () => (await api.get<{ data: RoutingMe }>('/routing/me')).data });
  const pull = useQuietAction((queueId?: string) => api.post<{ data: PulledConversation }>('/routing/pull', undefined, { query: { queueId } }).then((r) => r.data), 'inbox');
  return { me, pull: (queueId) => pull.mutateAsync(queueId) };
}
