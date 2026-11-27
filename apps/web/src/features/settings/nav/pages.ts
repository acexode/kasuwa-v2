import {
  AtSign, Bell, BookOpen, Bot, Building2, CalendarDays, ChartNoAxesColumn, CheckCheck, Code2, Database, FileLock2, FlaskConical, GitBranch, Globe, Handshake,
  KeyRound, Layers, Link2, LockKeyhole, Mail, MessageSquare, MessagesSquare, Palette, Phone, Puzzle, ScrollText, Shield, ShieldCheck, Shuffle, SlidersHorizontal,
  Split, Star, UserRound, Users, UsersRound, Waypoints, Workflow,
} from 'lucide-react';
import { registerSettingsPage, type SettingsGroup, type SettingsPage } from './registry';

/**
 * Every settings route that exists today. Labels live in messages/<locale>/settingsNav.json as `settingsNav.pages.<id>`.
 * New pages: call registerSettingsPage from your own register.ts (see apps/web/README.md, "Settings navigation").
 */
type Row = [group: SettingsGroup, id: string, path: string, icon: SettingsPage['icon'], flag?: string, match?: 'exact' | 'prefix'];

const ROWS: Row[] = [
  ['user', 'profile', 'profile', UserRound],
  ['user', 'experience', 'experience', Palette],
  ['user', 'notifications', 'notifications', Bell],
  ['user', 'accounts', 'accounts', AtSign, undefined],
  ['user', 'preferences', 'preferences', SlidersHorizontal],

  ['workspace', 'workspace', 'workspace', Building2, 'WORKSPACE'],
  ['workspace', 'members', 'members', Users, 'WORKSPACE_MEMBERS'],
  ['workspace', 'teams', 'teams', UsersRound],
  ['workspace', 'roles', 'roles', Shield, 'ROLES'],
  ['workspace', 'security', 'security', LockKeyhole, 'SECURITY'],
  ['workspace', 'data-model', 'data-model', Database, 'DATA_MODEL'],
  ['workspace', 'navigation', 'navigation', Layers, 'LAYOUTS'],
  ['workspace', 'ai', 'ai', Bot, 'AI_SETTINGS'],
  ['workspace', 'apps', 'apps', Puzzle, 'APPLICATIONS'],
  ['workspace', 'api-keys', 'api-keys', KeyRound, 'API_KEYS_AND_WEBHOOKS'],
  ['workspace', 'webhooks', 'developers/webhooks', Link2, 'API_KEYS_AND_WEBHOOKS'],
  ['workspace', 'functions', 'developers/functions', Code2, 'API_KEYS_AND_WEBHOOKS'],
  ['workspace', 'usage', 'usage', ChartNoAxesColumn],
  ['workspace', 'audit', 'audit', ScrollText, 'SECURITY'],
  ['workspace', 'approvals', 'approvals', CheckCheck],
  ['workspace', 'pipelines', 'pipelines', GitBranch],
  ['workspace', 'lead-assignment', 'lead-assignment', Shuffle],
  ['workspace', 'dispositions', 'dispositions', Split],
  ['workspace', 'blueprint', 'blueprint', Workflow],
  ['workspace', 'booking-pages', 'booking-pages', CalendarDays],
  ['workspace', 'channels', 'channels', Waypoints],
  ['workspace', 'routing', 'routing', Shuffle],
  ['workspace', 'sending-domains', 'sending-domains', Mail, 'WORKSPACE'],
  ['workspace', 'telephony', 'telephony', Phone],
  ['workspace', 'scripts', 'scripts', BookOpen],
  ['workspace', 'portals', 'portals', Globe],
  ['workspace', 'partners', 'partners', Handshake],
  ['workspace', 'chat', 'chat', MessageSquare],
  ['workspace', 'sandboxes', 'sandboxes', FlaskConical],
  ['workspace', 'compliance', 'compliance', ShieldCheck],
  ['workspace', 'privacy', 'privacy', FileLock2],

  ['other', 'community', 'community', MessagesSquare],
];

ROWS.forEach(([group, id, path, icon, flag, match], i) =>
  registerSettingsPage({
    group, id, labelKey: `settingsNav.pages.${id}`, icon: icon ?? Star, flag, match,
    href: (t) => `/${t}/settings/${path}`,
    order: (group === 'user' ? 10 : group === 'workspace' ? 100 : 500) + i,
  }),
);
