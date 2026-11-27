import type { NavItem } from '@/shell/registry/nav';

/**
 * RECORDS GROUP: which objects the rail's Records group lists.
 *
 * The rail lists user-facing objects that are not already in a hub. Every object below is hidden from it, by `apiName`.
 * Anything not named here is shown, so custom objects always appear (unless an admin placed them in a hub).
 * `is_system` is true for every built-in object, so it cannot decide this; this list does.
 * Hidden objects stay reachable from record pages, search, the command menu and the data model settings.
 */
export const HIDDEN_FROM_RECORDS: Record<string, string> = {
  // In a hub already, or opened from somewhere the sitemap names.
  company: 'Sales > Accounts',
  person: 'Sales > Contacts',
  lead: 'Sales > Leads',
  opportunity: 'Sales > Opportunities',
  quote: 'Sales > Quotes',
  invoice: 'Sales > Invoices',
  payment: 'Sales > Payments',
  paymentLink: 'Sales > Payments',
  territory: 'Sales > Territories',
  product: 'Sales > Catalogue',
  priceBook: 'Sales > Catalogue',
  ticket: 'Service > Tickets',
  knowledgeArticle: 'Service > Knowledge base',
  surveyResponse: 'Service > Surveys',
  segment: 'Marketing > Segments',
  journey: 'Marketing > Journeys',
  sequence: 'Marketing > Sequences',
  marketingForm: 'Marketing > Forms and pages',
  landingPage: 'Marketing > Forms and pages',
  marketingEvent: 'Marketing > Events',
  eventRegistration: 'Marketing > Events (attendees)',
  call: 'Contact centre > Calls',
  ticketQueue: 'Contact centre > Queues',
  conversation: 'Conversations',
  task: 'My work > Tasks',
  note: 'Notes have no nav entry; they are read on the record they belong to',
  // Link and join tables.
  noteTarget: 'link table',
  taskTarget: 'link table',
  contactRole: 'link table',
  opportunityCompetitor: 'link table',
  opportunitySplit: 'opportunity child table',
  opportunityTeamMember: 'opportunity child table',
  // Line tables.
  quoteLine: 'line table',
  salesOrderLine: 'line table',
  purchaseOrderLine: 'line table',
  invoiceLine: 'line table',
  priceBookEntry: 'line table',
  opportunityProduct: 'line table',
  // Plumbing.
  timelineActivity: 'timeline plumbing',
  attachment: 'files are shown on the record',
  chatMessage: 'messages are read inside a conversation',
  pipelineStage: 'part of a pipeline',
  partnerAsset: 'child of Partners',
  // Rule and config objects that have a settings page.
  pipeline: 'Settings > Pipelines',
  leadAssignmentRule: 'Settings > Lead assignment',
  leadFieldMapping: 'Settings > Lead assignment',
  territoryModel: 'Sales > Territories',
  quota: 'Sales > Forecast',
  productRule: 'catalogue configuration',
  taxRule: 'catalogue configuration',
  discountSchedule: 'catalogue configuration',
  customButton: 'Settings > Layout',
  documentTemplate: 'document settings',
  tag: 'label configuration',
  badge: 'Contact centre > Leaderboard',
  contest: 'Contact centre > Leaderboard',
  communityCategory: 'Settings > Community moderation',
  communityTopic: 'Settings > Community moderation',
  communityReply: 'Settings > Community moderation',
  consentRecord: 'Settings > Compliance',
  dndEntry: 'Settings > Compliance',
  dsarRequest: 'Settings > Data requests',
  legalHold: 'Settings > Compliance',
  retentionPolicy: 'Settings > Compliance',
};

export const isHiddenFromRecords = (apiName: string) => apiName in HIDDEN_FROM_RECORDS;

/**
 * Rail icon by object `apiName`, for objects whose stored icon name would share a drawing with another rail item
 * or has no drawing in the set. The stored names stay as they are; this only picks the drawing the rail shows.
 */
export const RECORD_ICON_BY_API_NAME: Record<string, string> = {
  checkIn: 'check-in',
  competitor: 'competitors',
  dealRegistration: 'deal-registration',
  esignEnvelope: 'e-signature',
  household: 'home',
  mdfRequest: 'mdf-requests',
  partner: 'partners',
  purchaseOrder: 'purchase-orders',
  salesOrder: 'sales-orders',
  subscription: 'subscriptions',
};

type ObjectLike = { apiName: string; labelPlural: string; icon?: string | null };

/** The nav items for the active objects: one per object, with the rail's drawing chosen. Which of them show is `buildRail`'s call. */
export const objectNavItems = (objs: ObjectLike[]): NavItem[] =>
  objs.map((o, i) => ({
    id: `object.${o.apiName}`,
    label: o.labelPlural,
    icon: RECORD_ICON_BY_API_NAME[o.apiName] ?? o.icon ?? undefined,
    href: (t) => `/${t}/objects/${o.apiName}`,
    section: 'objects',
    order: i,
    mobile: i < 3,
  }));
