import { registerSettingsPage, type SettingsGroup, type SettingsPage } from './registry';

/**
 * Every settings route that exists today. Labels live in messages/<locale>/settingsNav.json as `settingsNav.pages.<id>`.
 * New pages: call registerSettingsPage from your own register.ts (see apps/web/README.md, "Settings navigation").
 */
type Row = [group: SettingsGroup, id: string, path: string, icon: SettingsPage['icon'], flag?: string, match?: 'exact' | 'prefix'];

/** Page order inside each group follows the design's Settings home (page 000). Pages the design does not list sit in the nearest group. */
const ROWS: Row[] = [
  ['you', 'profile', 'profile', 'profile-card', undefined, 'exact'],
  ['you', 'experience', 'experience', 'palette'],
  ['you', 'notifications', 'notifications', 'notifications'],
  ['you', 'accounts', 'accounts', 'at-sign', undefined],
  ['you', 'profile-security', 'profile/security', 'passkey'],
  ['you', 'api-keys', 'api-keys', 'key', 'API_KEYS_AND_WEBHOOKS'],
  ['you', 'preferences', 'preferences', 'admin'], // not in the design: closest is "You"

  ['workspace', 'workspace', 'workspace', 'accounts', 'WORKSPACE'],
  ['workspace', 'members', 'members', 'contacts', 'WORKSPACE_MEMBERS'],
  ['workspace', 'teams', 'teams', 'teams'],
  ['workspace', 'programmes', 'programmes', 'briefcase', 'WORKSPACE_MEMBERS'], // W24-A
  ['workspace', 'roles', 'roles', 'roles-badge', 'ROLES'],
  ['workspace', 'permission-sets', 'permission-sets', 'check-square', 'ROLES'], // W24-A
  ['workspace', 'record-access', 'record-access', 'layers', 'ROLES'], // W24-A
  ['workspace', 'security', 'security', 'lock', 'SECURITY'],
  ['workspace', 'usage', 'usage', 'bar-chart'],
  ['workspace', 'sandboxes', 'sandboxes', 'sandbox'],
  ['workspace', 'approvals', 'approvals', 'read'], // not in the design
  ['workspace', 'community', 'community', 'community'], // not in the design

  ['data', 'data-model', 'data-model', 'database', 'DATA_MODEL'],
  ['data', 'currency', 'currency', 'currency'], // W24-A
  ['data', 'pipelines', 'pipelines', 'board'],
  ['data', 'blueprint', 'blueprint', 'workflows'],
  ['data', 'lead-assignment', 'lead-assignment', 'shuffle'],
  ['data', 'lead-capture', 'lead-capture', 'trigger', 'SALES_ADMIN'], // W24-C

  ['channels', 'channels', 'channels', 'channels'],
  ['channels', 'sending-domains', 'sending-domains', 'email', 'WORKSPACE'],
  ['channels', 'telephony', 'telephony', 'call'],
  ['channels', 'routing', 'routing', 'routing'],
  ['channels', 'dispositions', 'dispositions', 'split'],
  ['channels', 'service-desk', 'service-desk', 'wrench'],
  ['channels', 'ticket-rules', 'ticket-rules', 'alarm'],
  ['channels', 'shared-inboxes', 'shared-inboxes', 'inbox'],
  ['channels', 'scripts', '/scripts', 'knowledge-base'], // not in the design: a shortcut to the call centre's scripts (a leading slash is a tenant-level route, not under /settings)

  ['layouts', 'navigation', 'navigation', 'sitemap', 'LAYOUTS'],
  ['layouts', 'layout', 'layout', 'page-layout', 'LAYOUTS'],
  ['layouts', 'views', 'views', 'table', 'VIEWS'],
  ['layouts', 'portals', 'portals', 'webchat'],
  ['layouts', 'booking-pages', 'booking-pages', 'calendar'],

  ['ai', 'ai', 'ai', 'chatbots', 'AI_SETTINGS', 'exact'],
  ['ai', 'ai-agents', 'ai/agents', 'agent-console', 'AI_SETTINGS'],
  ['ai', 'ai-prompts', 'ai/prompts', 'script-doc', 'AI_SETTINGS'],
  ['ai', 'ai-tools', 'ai/tools', 'bundle', 'AI_SETTINGS'],
  ['ai', 'ai-skills', 'ai/skills', 'sparkles', 'AI_SETTINGS'],
  ['ai', 'ai-mcp', 'ai/mcp', 'transfer', 'AI_SETTINGS'],

  ['integrations', 'apps', 'apps', 'apps', 'APPLICATIONS'],
  ['integrations', 'chat', 'chat', 'sms'],
  ['integrations', 'webhooks', 'developers/webhooks', 'link', 'API_KEYS_AND_WEBHOOKS'],
  ['integrations', 'functions', 'developers/functions', 'api', 'API_KEYS_AND_WEBHOOKS'], // not in the design
  ['integrations', 'partners', 'partners', 'partners'],

  ['compliance', 'compliance', 'compliance', 'shield-check', undefined, 'exact'],
  ['compliance', 'dnd', 'compliance/dnd', 'dnd-alert'],
  ['compliance', 'retention', 'compliance/retention', 'archive'],
  ['compliance', 'encryption', 'compliance/encryption', 'hash'],
  ['compliance', 'privacy', 'privacy', 'file-lock'],
  ['compliance', 'registers', 'compliance/registers', 'globe-meridian'],
  ['compliance', 'audit', 'audit', 'audit-log', 'SECURITY'],
  ['compliance', 'legal', 'legal', 'scale', 'WORKSPACE'],
];

ROWS.forEach(([group, id, path, icon, flag, match], i) =>
  registerSettingsPage({
    group, id, labelKey: `settingsNav.pages.${id}`, icon, flag, match,
    href: (t) => (path.startsWith('/') ? `/${t}${path}` : `/${t}/settings/${path}`),
    order: i,
  }),
);
