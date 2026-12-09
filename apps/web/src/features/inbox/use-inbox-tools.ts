'use client';

import { ready, type FixtureQuery } from '@/lib/fixture-hook';
import { PERSON_HITS_FIXTURE, ROUTING_ME_ONLINE } from './inbox-tools.fixtures';

/** A contact the agent can link a conversation to (`GET /records/person?search=`). */
export type PersonHit = { id: string; name: string; email: string | null; phone: string | null; company: string | null };

/** `GET /routing/me` (routing.service.ts `profile`): the signed-in agent's presence, skills and per-channel limits. */
export type RoutingMe = { memberId: string; presence: 'ONLINE' | 'AWAY' | 'OFFLINE'; skills: string[]; capacity: Record<string, number>; presenceAt: string | null };

/** `POST /routing/pull` answers the claimed conversation (inbox `Conversation`) or `null` when nothing suitable is waiting. */
export type PulledConversation = { id: string; subject: string; channel: string; contactAddress: string | null } | null;

export function usePersonSearch(q: string): FixtureQuery<PersonHit[]> {
  const needle = q.trim().toLowerCase();
  if (needle.length < 2) return ready([]);
  return ready(PERSON_HITS_FIXTURE.filter((p) => `${p.name} ${p.email ?? ''} ${p.company ?? ''}`.toLowerCase().includes(needle)));
}

export type ConversationContactApi = {
  /** `POST /inbox/conversations/:id/create-contact` `{ firstName, lastName }`: also links the new person. */
  create: (input: { firstName: string; lastName?: string }) => Promise<{ personId: string }>;
  /** `POST /inbox/conversations/:id/contact` `{ personId }`. */
  link: (personId: string) => Promise<void>;
};

export function useConversationContact(conversationId: string): ConversationContactApi {
  void conversationId; // the real hook builds the /inbox/conversations/:id/... URLs from it
  return { create: async () => ({ personId: 'p-new' }), link: async () => undefined };
}

export type RoutingApi = {
  me: FixtureQuery<RoutingMe>;
  /** `POST /routing/pull[?queueId]`. The API answers 400 unless the agent is ONLINE. */
  pull: (queueId?: string) => Promise<PulledConversation>;
};

export function useRouting(): RoutingApi {
  return { me: ready(ROUTING_ME_ONLINE), pull: async () => ({ id: 'cv-pulled', subject: 'Chiamaka Obi', channel: 'WHATSAPP', contactAddress: '+2348035550142' }) };
}
