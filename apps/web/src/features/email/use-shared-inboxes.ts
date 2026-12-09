'use client';

import { PermissionFlag } from '@kasuwa/shared';
import { fixtureId, ready, useCan, useFixtureRows, type FixtureQuery } from '@/lib/fixture-hook';
import type { MessageView } from './email-widget';
import { SHARED_INBOXES_FIXTURE, SHARED_INBOX_MESSAGES_FIXTURE } from './shared-inboxes.fixtures';

/**
 * A team mailbox. `POST /shared-inboxes` returns `{ channelId, accountId, inboundAddress }`; the rest comes from the channel
 * (`GET /message-channels` filtered to type `shared_inbox`, since there is no list route of its own: see the report).
 */
export type SharedInbox = { channelId: string; accountId: string; name: string; teamAddress: string; inboundAddress: string; unread: number; lastMessageAt: string | null };

export type SharedInboxesApi = {
  inboxes: FixtureQuery<SharedInbox[]>;
  /** `POST /shared-inboxes` needs the CONNECTED_ACCOUNTS flag. */
  canCreate: boolean;
  create: (input: { teamAddress: string; name?: string }) => Promise<SharedInbox>;
};

export function useSharedInboxes(): SharedInboxesApi {
  const canCreate = useCan(PermissionFlag.CONNECTED_ACCOUNTS);
  const [rows, setRows] = useFixtureRows(SHARED_INBOXES_FIXTURE);
  return {
    inboxes: ready(rows),
    canCreate,
    create: async ({ teamAddress, name }) => {
      const row: SharedInbox = { channelId: fixtureId('ch'), accountId: fixtureId('acc'), name: name || teamAddress, teamAddress, inboundAddress: `inbox-${Math.random().toString(16).slice(2, 12)}@mail.kasuwa.app`, unread: 0, lastMessageAt: null };
      setRows((r) => [...r, row]);
      return row;
    },
  };
}

/** `GET /shared-inboxes/:channelId/messages`: the newest 50 messages of the team mailbox. */
export function useSharedInboxMessages(channelId: string | null): FixtureQuery<MessageView[]> {
  return channelId ? ready(SHARED_INBOX_MESSAGES_FIXTURE[channelId] ?? []) : { data: undefined, isLoading: false, isError: false };
}
