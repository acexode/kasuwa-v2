export type PortalKind = 'customer' | 'partner' | 'bpo';
export const PORTAL_KINDS: PortalKind[] = ['customer', 'partner', 'bpo'];

/** Portal permissions are plain strings checked by `PortalRoute`. They never overlap with tenant PermissionFlags. */
export const PORTAL_PERMISSIONS = [
  'tickets.read', 'tickets.read_account', 'tickets.create', 'tickets.reply', 'csat.submit', 'kb.read', 'answerbot.use',
  'community.read', 'community.post',
  'partner.deals', 'partner.leads', 'partner.mdf', 'partner.assets', 'partner.opportunities', 'partner.referrals', 'partner.team',
  'bpo.dashboard', 'bpo.reports', 'bpo.tickets', 'bpo.usage', 'bpo.scripts', 'bpo.recordings', 'bpo.qa',
  'account.users',
] as const;
export type PortalPermission = (typeof PORTAL_PERMISSIONS)[number];

export type DefaultRole = { key: string; label: string; permissions: PortalPermission[] };

const CUSTOMER_COMMON: PortalPermission[] = ['tickets.read', 'tickets.create', 'tickets.reply', 'csat.submit', 'kb.read', 'answerbot.use', 'community.read', 'community.post'];
const PARTNER_COMMON: PortalPermission[] = ['partner.deals', 'partner.leads', 'partner.mdf', 'partner.assets', 'partner.opportunities', 'partner.referrals', 'kb.read', 'community.read', 'community.post'];

export const DEFAULT_ROLES: Record<PortalKind, DefaultRole[]> = {
  customer: [
    { key: 'customer_admin', label: 'Account admin', permissions: [...CUSTOMER_COMMON, 'tickets.read_account', 'account.users'] },
    { key: 'customer_user', label: 'Contact', permissions: CUSTOMER_COMMON },
  ],
  partner: [
    { key: 'partner_admin', label: 'Partner admin', permissions: [...PARTNER_COMMON, 'partner.team'] },
    { key: 'partner_rep', label: 'Partner rep', permissions: PARTNER_COMMON },
  ],
  bpo: [
    { key: 'client_executive', label: 'Client executive', permissions: ['bpo.dashboard', 'bpo.reports', 'bpo.tickets', 'bpo.usage', 'bpo.scripts', 'bpo.recordings', 'bpo.qa'] },
    { key: 'client_viewer', label: 'Client viewer', permissions: ['bpo.dashboard', 'bpo.reports', 'bpo.tickets'] },
  ],
};

/** Default role key for an invited user of each kind when none is given. */
export const DEFAULT_ROLE_KEY: Record<PortalKind, string> = { customer: 'customer_user', partner: 'partner_rep', bpo: 'client_viewer' };

/** Accent names map to design tokens in the web portal layout; free-form colours are refused. */
export const BRAND_ACCENTS = ['blue', 'green', 'purple', 'orange', 'red', 'teal', 'pink', 'gray'] as const;
