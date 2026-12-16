/**
 * Starting sidebar layouts per business type. The first RAIL_LIMIT items become the sidebar rail; the rest stay in the
 * menu behind "More". Workspace admins can reorder, hide or add items afterwards in Settings → Navigation.
 */
export const BUSINESS_KINDS = ['bpo', 'b2b', 'service', 'small'] as const;
export type BusinessKind = (typeof BUSINESS_KINDS)[number];

/** How many menu items the sidebar rail shows; the Navigation editor previews the same number. */
export const RAIL_LIMIT = 8;

export type RailKey = 'home' | 'inbox' | 'contacts' | 'accounts' | 'deals' | 'tickets' | 'calls' | 'reports' | 'queues' | 'wallboard' | 'qa' | 'payments' | 'scripts' | 'automation';

export type RailDestinationSeed = {
  /** English default label. The web app shows a translation while the label is still this text. */
  label: string;
  /** A name from the shared icon map (used by the editor and for items the rail has no drawn icon for). */
  icon: string;
  type: 'LINK' | 'OBJECT';
  target: Record<string, string>;
};

export const RAIL_DESTINATIONS: Record<RailKey, RailDestinationSeed> = {
  home: { label: 'Home', icon: 'home', type: 'LINK', target: { rail: 'home', url: '/' } },
  inbox: { label: 'Inbox', icon: 'message-circle', type: 'LINK', target: { rail: 'inbox', url: '/inbox' } },
  contacts: { label: 'Contacts', icon: 'users', type: 'OBJECT', target: { rail: 'contacts', objectApiName: 'person' } },
  accounts: { label: 'Accounts', icon: 'building', type: 'OBJECT', target: { rail: 'accounts', objectApiName: 'company' } },
  deals: { label: 'Deals', icon: 'target', type: 'OBJECT', target: { rail: 'deals', objectApiName: 'opportunity' } },
  tickets: { label: 'Tickets', icon: 'ticket', type: 'LINK', target: { rail: 'tickets', url: '/service' } },
  calls: { label: 'Calls', icon: 'phone', type: 'LINK', target: { rail: 'calls', url: '/calls' } },
  reports: { label: 'Reports', icon: 'chart', type: 'LINK', target: { rail: 'reports', url: '/reports' } },
  queues: { label: 'Queues', icon: 'list-ordered', type: 'LINK', target: { rail: 'queues', url: '/queues' } },
  wallboard: { label: 'Wallboard', icon: 'activity', type: 'LINK', target: { rail: 'wallboard', url: '/wallboards' } },
  qa: { label: 'QA', icon: 'search', type: 'LINK', target: { rail: 'qa', url: '/qa' } },
  payments: { label: 'Payments', icon: 'receipt', type: 'LINK', target: { rail: 'payments', url: '/payments' } },
  scripts: { label: 'Scripts', icon: 'file-text', type: 'LINK', target: { rail: 'scripts', url: '/scripts' } },
  automation: { label: 'Automation', icon: 'workflow', type: 'LINK', target: { rail: 'automation', url: '/workflows' } },
};

/** Order matters: it is the order of the sidebar. Items past RAIL_LIMIT are still in the menu. */
export const RAIL_PRESETS: Record<BusinessKind, RailKey[]> = {
  /** Contact centres live in calls and queues; QA and the wallboard come next. */
  bpo: ['home', 'inbox', 'calls', 'queues', 'wallboard', 'qa', 'contacts', 'reports', 'tickets', 'scripts'],
  /** Selling: people, companies and deals first. */
  b2b: ['home', 'inbox', 'contacts', 'accounts', 'deals', 'calls', 'tickets', 'reports', 'automation'],
  /** Support: tickets right after the inbox. */
  service: ['home', 'inbox', 'tickets', 'contacts', 'accounts', 'calls', 'reports', 'queues', 'automation'],
  /** Small business: WhatsApp-style inbox, simple sales and payments. */
  small: ['home', 'inbox', 'contacts', 'deals', 'payments', 'tickets', 'reports', 'calls'],
};

export const isBusinessKind = (v: unknown): v is BusinessKind => typeof v === 'string' && (BUSINESS_KINDS as readonly string[]).includes(v);
