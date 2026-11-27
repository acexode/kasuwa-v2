import type { Command } from '@/shell/registry/commands';

/**
 * Permission flag each existing command needs. Commands registered by other features carry no metadata,
 * so the menu consults this table (and `Command.requires`) to hide what the user could not run anyway.
 */
export const COMMAND_FLAGS: Record<string, string> = {
  'views.import': 'IMPORT_CSV',
  'views.export': 'EXPORT_CSV',
  'views.create': 'VIEWS',
  'settings.dataModel': 'DATA_MODEL',
  'nav.settings-data-model': 'DATA_MODEL',
  'settings.audit': 'AUDIT_LOGS',
  'settings.ai': 'AI_SETTINGS',
  'settings.accounts': 'CONNECTED_ACCOUNTS',
  'settings.compliance': 'COMPLIANCE_ADMIN',
  'settings.legal-holds': 'LEGAL_HOLD_MANAGE',
  'settings.privacy': 'DSAR_MANAGE',
  'settings.partners': 'PARTNERS_MANAGE',
  'settings.portals': 'PORTALS_MANAGE',
  'settings.community': 'COMMUNITY_MODERATE',
  'settings.chat': 'CHATOPS_MANAGE',
  'settings.channels': 'CHANNELS_MANAGE',
  'settings.routing': 'ROUTING_MANAGE',
  'qa.scorecards': 'QA_MANAGE',
  'sandboxes.open': 'SANDBOX_MANAGE',
  'telephony.settings': 'TELEPHONY_ADMIN',
  'apps.installed': 'APPLICATIONS',
  'apps.marketplace': 'APPLICATIONS',
  'ai.ask': 'AI',
  ai: 'AI',
};

export const flagFor = (c: Pick<Command, 'id' | 'requires'>): string | undefined => c.requires ?? COMMAND_FLAGS[c.id];
