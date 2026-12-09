'use client';

import { useState } from 'react';
import { PermissionFlag } from '@kasuwa/shared';
import { ready, useCan, type FixtureQuery } from '@/lib/fixture-hook';
import { SERVICE_SETTINGS_FIXTURE, SERVICE_SETTINGS_OPTIONS } from './service-settings.fixtures';

/** `GET|PATCH /service/settings` (apps/api service.controller.ts): the body of `data`. */
export type ServiceSettings = { emailAccountId: string | null; inboundChannelIds: string[]; defaultQueueId: string | null };
/** Choices for the three fields: connected email accounts, channels and ticket queues (`/connected-accounts`, `/channels`, `/records/ticketQueue`). */
export type ServiceSettingsOptions = {
  accounts: { id: string; handle: string }[];
  channels: { id: string; name: string; kind: string }[];
  queues: { id: string; name: string }[];
};

export type ServiceSettingsApi = {
  settings: FixtureQuery<ServiceSettings>;
  options: FixtureQuery<ServiceSettingsOptions>;
  canEdit: boolean;
  save: (patch: Partial<ServiceSettings>) => Promise<ServiceSettings>;
};

export function useServiceSettings(): ServiceSettingsApi {
  const canEdit = useCan(PermissionFlag.SERVICE_ADMIN);
  const [current, setCurrent] = useState(SERVICE_SETTINGS_FIXTURE);
  return {
    settings: ready(current),
    options: ready(SERVICE_SETTINGS_OPTIONS),
    canEdit,
    save: async (patch) => {
      const next = { ...current, ...patch };
      setCurrent(next);
      return next;
    },
  };
}
