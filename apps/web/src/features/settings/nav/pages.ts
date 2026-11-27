import { registerSettingsPage, type SettingsGroup, type SettingsPage } from './registry';

/**
 * Every settings route that exists today. Labels live in messages/<locale>/settingsNav.json as `settingsNav.pages.<id>`.
 * New pages: call registerSettingsPage from your own register.ts (see apps/web/README.md, "Settings navigation").
 */
type Row = [group: SettingsGroup, id: string, path: string, icon: SettingsPage['icon'], flag?: string, match?: 'exact' | 'prefix'];

const ROWS: Row[] = [
  ['user', 'profile', 'profile', 'profile-card'],
  ['user', 'experience', 'experience', 'palette'],
  ['user', 'notifications', 'notifications', 'notifications'],
  ['user', 'accounts', 'accounts', 'at-sign', undefined],
  ['user', 'preferences', 'preferences', 'admin'],

  ['workspace', 'workspace', 'workspace', 'accounts', 'WORKSPACE'],
  ['workspace', 'members', 'members', 'contacts', 'WORKSPACE_MEMBERS'],
  ['workspace', 'teams', 'teams', 'teams'],
  ['workspace', 'roles', 'roles', 'roles-badge', 'ROLES'],
  ['workspace', 'security', 'security', 'lock', 'SECURITY'],
  ['workspace', 'data-model', 'data-model', 'database', 'DATA_MODEL'],
  ['workspace', 'navigation', 'navigation', 'sitemap', 'LAYOUTS'],
  ['workspace', 'ai', 'ai', 'chatbots', 'AI_SETTINGS'],
  ['workspace', 'apps', 'apps', 'apps', 'APPLICATIONS'],
  ['workspace', 'api-keys', 'api-keys', 'key', 'API_KEYS_AND_WEBHOOKS'],
  ['workspace', 'webhooks', 'developers/webhooks', 'link', 'API_KEYS_AND_WEBHOOKS'],
  ['workspace', 'functions', 'developers/functions', 'api', 'API_KEYS_AND_WEBHOOKS'],
  ['workspace', 'usage', 'usage', 'bar-chart'],
  ['workspace', 'audit', 'audit', 'audit-log', 'SECURITY'],
  ['workspace', 'approvals', 'approvals', 'read'],
  ['workspace', 'pipelines', 'pipelines', 'board'],
  ['workspace', 'lead-assignment', 'lead-assignment', 'shuffle'],
  ['workspace', 'dispositions', 'dispositions', 'split'],
  ['workspace', 'blueprint', 'blueprint', 'workflows'],
  ['workspace', 'booking-pages', 'booking-pages', 'calendar'],
  ['workspace', 'channels', 'channels', 'channels'],
  ['workspace', 'routing', 'routing', 'routing'],
  ['workspace', 'sending-domains', 'sending-domains', 'email', 'WORKSPACE'],
  ['workspace', 'telephony', 'telephony', 'call'],
  ['workspace', 'scripts', 'scripts', 'knowledge-base'],
  ['workspace', 'portals', 'portals', 'webchat'],
  ['workspace', 'partners', 'partners', 'partners'],
  ['workspace', 'chat', 'chat', 'sms'],
  ['workspace', 'sandboxes', 'sandboxes', 'sandbox'],
  ['workspace', 'compliance', 'compliance', 'shield-check'],
  ['workspace', 'privacy', 'privacy', 'file-lock'],

  ['other', 'community', 'community', 'community'],
];

ROWS.forEach(([group, id, path, icon, flag, match], i) =>
  registerSettingsPage({
    group, id, labelKey: `settingsNav.pages.${id}`, icon, flag, match,
    href: (t) => `/${t}/settings/${path}`,
    order: (group === 'user' ? 10 : group === 'workspace' ? 100 : 500) + i,
  }),
);
