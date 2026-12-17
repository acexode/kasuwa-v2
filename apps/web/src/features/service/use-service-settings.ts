'use client';

import { PermissionFlag } from '@kasuwa/shared/permission-flags';
import { api } from '@/lib/api';
import { useCan, type QueryShape } from '@/lib/use-can';
import { useQuietAction } from '@/lib/use-quiet-action';
import { useServiceQuery } from './hooks';

/** `GET|PATCH /service/settings` (apps/api service.controller.ts): the body of `data`. */
export type ServiceSettings = { emailAccountId: string | null; inboundChannelIds: string[]; defaultQueueId: string | null };
/** Choices for the three fields: connected email accounts, channels and ticket queues (`/connected-accounts`, `/channels`, `/records/ticketQueue`). */
export type ServiceSettingsOptions = {
  accounts: { id: string; handle: string }[];
  channels: { id: string; name: string; kind: string }[];
  queues: { id: string; name: string }[];
};

export type ServiceSettingsApi = {
  settings: QueryShape<ServiceSettings>;
  options: QueryShape<ServiceSettingsOptions>;
  canEdit: boolean;
  save: (patch: Partial<ServiceSettings>) => Promise<ServiceSettings>;
};

export function useServiceSettings(): ServiceSettingsApi {
  const canEdit = useCan(PermissionFlag.SERVICE_ADMIN);
  const settings = useServiceQuery<ServiceSettings>('/service/settings');
  const accounts = useServiceQuery<{ id: string; handle: string; capabilities?: string[] }[]>('/connected-accounts');
  // Only mailboxes open tickets today (the `email.received` handler reads this list), so the choices are the message channels.
  const channels = useServiceQuery<{ id: string; handle: string }[]>('/message-channels');
  const queues = useServiceQuery<{ id: string; name: string }[]>('/records/ticketQueue?limit=100');
  const patch = useQuietAction((p: Partial<ServiceSettings>) => api.patch<{ data: ServiceSettings }>('/service/settings', p).then((r) => r.data), 'service');
  const loading = accounts.isLoading || channels.isLoading || queues.isLoading;
  const failed = accounts.isError || channels.isError || queues.isError;
  return {
    settings,
    options: {
      data: accounts.data && channels.data && queues.data ? { accounts: accounts.data.map((a) => ({ id: a.id, handle: a.handle })), channels: channels.data.map((c) => ({ id: c.id, name: c.handle, kind: 'EMAIL' })), queues: queues.data } : undefined,
      isLoading: loading,
      isError: failed,
    },
    canEdit,
    save: (p) => patch.mutateAsync(p),
  };
}
