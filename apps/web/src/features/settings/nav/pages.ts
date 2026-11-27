import { AtSign, Database, FileLock2, Handshake, KeyRound, Layers, MessagesSquare, Palette, Puzzle, ScrollText, Shield, Shuffle, Split, Waypoints } from 'lucide-react';
import { AbTestsIcon, AccountsIcon, AdminIcon, ApiIcon, AutomationIcon, BarChartIcon, CalendarIcon, CallIcon, ChatbotsIcon, ContactsIcon, EmailIcon, KnowledgeBaseIcon, LinkIcon, LockIcon, NotificationsIcon, PeopleIcon, PersonIcon, ReadIcon, ShieldCheckIcon, SmsIcon, StarIcon, WebchatIcon, WorkflowsIcon } from '@kasuwa/ui';
import { registerSettingsPage, type SettingsGroup, type SettingsPage } from './registry';

/**
 * Every settings route that exists today. Labels live in messages/<locale>/settingsNav.json as `settingsNav.pages.<id>`.
 * New pages: call registerSettingsPage from your own register.ts (see apps/web/README.md, "Settings navigation").
 */
type Row = [group: SettingsGroup, id: string, path: string, icon: SettingsPage['icon'], flag?: string, match?: 'exact' | 'prefix'];

const ROWS: Row[] = [
  ['user', 'profile', 'profile', PersonIcon],
  ['user', 'experience', 'experience', Palette],
  ['user', 'notifications', 'notifications', NotificationsIcon],
  ['user', 'accounts', 'accounts', AtSign, undefined],
  ['user', 'preferences', 'preferences', AdminIcon],

  ['workspace', 'workspace', 'workspace', AccountsIcon, 'WORKSPACE'],
  ['workspace', 'members', 'members', ContactsIcon, 'WORKSPACE_MEMBERS'],
  ['workspace', 'teams', 'teams', PeopleIcon],
  ['workspace', 'roles', 'roles', Shield, 'ROLES'],
  ['workspace', 'security', 'security', LockIcon, 'SECURITY'],
  ['workspace', 'data-model', 'data-model', Database, 'DATA_MODEL'],
  ['workspace', 'navigation', 'navigation', Layers, 'LAYOUTS'],
  ['workspace', 'ai', 'ai', ChatbotsIcon, 'AI_SETTINGS'],
  ['workspace', 'apps', 'apps', Puzzle, 'APPLICATIONS'],
  ['workspace', 'api-keys', 'api-keys', KeyRound, 'API_KEYS_AND_WEBHOOKS'],
  ['workspace', 'webhooks', 'developers/webhooks', LinkIcon, 'API_KEYS_AND_WEBHOOKS'],
  ['workspace', 'functions', 'developers/functions', ApiIcon, 'API_KEYS_AND_WEBHOOKS'],
  ['workspace', 'usage', 'usage', BarChartIcon],
  ['workspace', 'audit', 'audit', ScrollText, 'SECURITY'],
  ['workspace', 'approvals', 'approvals', ReadIcon],
  ['workspace', 'pipelines', 'pipelines', AutomationIcon],
  ['workspace', 'lead-assignment', 'lead-assignment', Shuffle],
  ['workspace', 'dispositions', 'dispositions', Split],
  ['workspace', 'blueprint', 'blueprint', WorkflowsIcon],
  ['workspace', 'booking-pages', 'booking-pages', CalendarIcon],
  ['workspace', 'channels', 'channels', Waypoints],
  ['workspace', 'routing', 'routing', Shuffle],
  ['workspace', 'sending-domains', 'sending-domains', EmailIcon, 'WORKSPACE'],
  ['workspace', 'telephony', 'telephony', CallIcon],
  ['workspace', 'scripts', 'scripts', KnowledgeBaseIcon],
  ['workspace', 'portals', 'portals', WebchatIcon],
  ['workspace', 'partners', 'partners', Handshake],
  ['workspace', 'chat', 'chat', SmsIcon],
  ['workspace', 'sandboxes', 'sandboxes', AbTestsIcon],
  ['workspace', 'compliance', 'compliance', ShieldCheckIcon],
  ['workspace', 'privacy', 'privacy', FileLock2],

  ['other', 'community', 'community', MessagesSquare],
];

ROWS.forEach(([group, id, path, icon, flag, match], i) =>
  registerSettingsPage({
    group, id, labelKey: `settingsNav.pages.${id}`, icon: icon ?? StarIcon, flag, match,
    href: (t) => `/${t}/settings/${path}`,
    order: (group === 'user' ? 10 : group === 'workspace' ? 100 : 500) + i,
  }),
);
