import type { ServiceSettings, ServiceSettingsOptions } from './use-service-settings';

export const SERVICE_SETTINGS_FIXTURE: ServiceSettings = {
  emailAccountId: 'acc-support',
  inboundChannelIds: ['ch-wa', 'ch-mail'],
  defaultQueueId: 'q-general',
};

export const SERVICE_SETTINGS_EMPTY: ServiceSettings = { emailAccountId: null, inboundChannelIds: [], defaultQueueId: null };

export const SERVICE_SETTINGS_OPTIONS: ServiceSettingsOptions = {
  accounts: [
    { id: 'acc-support', handle: 'support@adebayo-logistics.ng' },
    { id: 'acc-care', handle: 'care@adebayo-logistics.ng' },
  ],
  channels: [
    { id: 'ch-wa', name: 'WhatsApp · Lagos hotline', kind: 'WHATSAPP' },
    { id: 'ch-mail', name: 'support@adebayo-logistics.ng', kind: 'EMAIL' },
    { id: 'ch-sms', name: 'SMS · 38020', kind: 'SMS' },
    { id: 'ch-web', name: 'Web chat · adebayo-logistics.ng', kind: 'WEBCHAT' },
  ],
  queues: [
    { id: 'q-general', name: 'General support' },
    { id: 'q-billing', name: 'Billing and payments' },
    { id: 'q-field', name: 'Field service · Lagos' },
  ],
};
