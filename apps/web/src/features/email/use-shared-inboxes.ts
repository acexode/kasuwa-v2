'use client';

import { PermissionFlag } from '@kasuwa/shared/permission-flags';
import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useCan, type QueryShape } from '@/lib/use-can';
import { useQuietAction } from '@/lib/use-quiet-action';
import type { MessageView } from './email-widget';
import { useList } from './hooks';

/**
 * A team mailbox from `GET /shared-inboxes`. The forwarding address is only sent to members who may create inboxes
 * (CONNECTED_ACCOUNTS), so it is null for everyone else.
 */
export type SharedInbox = { channelId: string; accountId: string; name: string; teamAddress: string; inboundAddress: string | null; unread: number; lastMessageAt: string | null };

export type SharedInboxesApi = {
  inboxes: QueryShape<SharedInbox[]>;
  /** `POST /shared-inboxes` needs the CONNECTED_ACCOUNTS flag. */
  canCreate: boolean;
  create: (input: { teamAddress: string; name?: string }) => Promise<{ channelId: string; accountId: string; inboundAddress: string }>;
};

export function useSharedInboxes(): SharedInboxesApi {
  const canCreate = useCan(PermissionFlag.CONNECTED_ACCOUNTS);
  const inboxes = useList<SharedInbox>('/shared-inboxes');
  const create = useQuietAction((i: { teamAddress: string; name?: string }) => api.post<{ data: { channelId: string; accountId: string; inboundAddress: string } }>('/shared-inboxes', i).then((r) => r.data), 'mail');
  return { inboxes, canCreate, create: (i) => create.mutateAsync(i) };
}

/** `GET /shared-inboxes/:channelId/messages`: the newest 50 messages of the team mailbox. */
export function useSharedInboxMessages(channelId: string | null): QueryShape<MessageView[]> {
  return useQuery({
    queryKey: qk(getTenant(), 'mail', 'shared-inbox-messages', channelId),
    enabled: !!channelId,
    queryFn: async () => (await api.get<{ data: MessageView[] }>(`/shared-inboxes/${channelId}/messages`)).data,
  });
}
