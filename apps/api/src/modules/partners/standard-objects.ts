import type { SelectOption } from '@kasuwa/shared';
import { registerStandardObject, type StdFieldDef } from '../../core/metadata/standard-objects';

const opts = (...items: [string, string, string?][]): SelectOption[] => items.map(([value, label, color], position) => ({ value, label, color, position }));

export const PARTNER_TIERS = ['REGISTERED', 'SILVER', 'GOLD', 'PLATINUM'] as const;
export type PartnerTier = (typeof PARTNER_TIERS)[number];
export const tierRank = (t: string | null | undefined): number => Math.max(0, PARTNER_TIERS.indexOf((t ?? 'REGISTERED') as PartnerTier));

export const TIER_OPTIONS = opts(['REGISTERED', 'Registered', 'gray'], ['SILVER', 'Silver', 'sky'], ['GOLD', 'Gold', 'yellow'], ['PLATINUM', 'Platinum', 'purple']);
export const DEAL_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'EXPIRED', 'WITHDRAWN', 'CONVERTED'] as const;
export const MDF_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CLAIM_SUBMITTED', 'CLAIM_APPROVED', 'CLAIM_REJECTED', 'PAID'] as const;

const ownerField = (): StdFieldDef => ({ apiName: 'ownerId', label: 'Owner', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' } });

registerStandardObject({
  apiName: 'partner', labelSingular: 'Partner', labelPlural: 'Partners', icon: 'handshake', tableName: 'partner', labelIdentifierField: 'name',
  fields: [
    { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
    { apiName: 'tier', label: 'Tier', type: 'SELECT', isNullable: false, defaultValue: 'REGISTERED', options: TIER_OPTIONS },
    { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'ACTIVE', options: opts(['ACTIVE', 'Active', 'green'], ['SUSPENDED', 'Suspended', 'red'], ['PROSPECT', 'Prospect', 'gray']) },
    { apiName: 'region', label: 'Region', type: 'TEXT' },
    { apiName: 'companyId', label: 'Account', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } },
    { apiName: 'leadCapacity', label: 'Open lead capacity', type: 'NUMBER', settings: { kind: 'int' } },
    { apiName: 'notes', label: 'Notes', type: 'TEXT' },
    ownerField(),
  ],
});

registerStandardObject({
  apiName: 'dealRegistration', labelSingular: 'Deal registration', labelPlural: 'Deal registrations', icon: 'file-check', tableName: 'deal_registration', labelIdentifierField: 'name',
  fields: [
    { apiName: 'name', label: 'Deal', type: 'TEXT', isNullable: false, defaultValue: '' },
    { apiName: 'partnerId', label: 'Partner', type: 'RELATION', isNullable: false, relation: { kind: 'MANY_TO_ONE', targetObject: 'partner', onDelete: 'RESTRICT' } },
    { apiName: 'customerName', label: 'Customer', type: 'TEXT', isNullable: false, defaultValue: '' },
    { apiName: 'customerDomain', label: 'Customer domain', type: 'TEXT' },
    { apiName: 'customerContactName', label: 'Customer contact', type: 'TEXT' },
    { apiName: 'customerEmail', label: 'Customer email', type: 'TEXT' },
    { apiName: 'companyId', label: 'Matched account', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } },
    { apiName: 'amount', label: 'Amount', type: 'CURRENCY' },
    { apiName: 'expectedCloseDate', label: 'Expected close', type: 'DATE' },
    { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'DRAFT', options: opts(['DRAFT', 'Draft', 'gray'], ['SUBMITTED', 'Submitted', 'blue'], ['APPROVED', 'Approved', 'green'], ['REJECTED', 'Rejected', 'red'], ['EXPIRED', 'Expired', 'orange'], ['WITHDRAWN', 'Withdrawn', 'gray'], ['CONVERTED', 'Converted', 'purple']) },
    { apiName: 'conflicts', label: 'Conflicts', type: 'RAW_JSON' },
    { apiName: 'decisionReason', label: 'Decision reason', type: 'TEXT' },
    { apiName: 'decidedAt', label: 'Decided at', type: 'DATE_TIME' },
    { apiName: 'expiresAt', label: 'Protection ends', type: 'DATE_TIME' },
    { apiName: 'opportunityId', label: 'Opportunity', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'opportunity' } },
    { apiName: 'notes', label: 'Notes', type: 'TEXT' },
  ],
});

registerStandardObject({
  apiName: 'mdfRequest', labelSingular: 'MDF request', labelPlural: 'MDF requests', icon: 'wallet', tableName: 'mdf_request', labelIdentifierField: 'title',
  fields: [
    { apiName: 'title', label: 'Activity', type: 'TEXT', isNullable: false, defaultValue: '' },
    { apiName: 'partnerId', label: 'Partner', type: 'RELATION', isNullable: false, relation: { kind: 'MANY_TO_ONE', targetObject: 'partner', onDelete: 'RESTRICT' } },
    { apiName: 'activityType', label: 'Activity type', type: 'TEXT' },
    { apiName: 'description', label: 'Description', type: 'TEXT' },
    { apiName: 'budget', label: 'Budget', type: 'CURRENCY' },
    { apiName: 'plannedStart', label: 'Planned start', type: 'DATE' },
    { apiName: 'plannedEnd', label: 'Planned end', type: 'DATE' },
    { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'DRAFT', options: opts(['DRAFT', 'Draft', 'gray'], ['SUBMITTED', 'Submitted', 'blue'], ['APPROVED', 'Approved', 'green'], ['REJECTED', 'Rejected', 'red'], ['CLAIM_SUBMITTED', 'Claim submitted', 'sky'], ['CLAIM_APPROVED', 'Claim approved', 'green'], ['CLAIM_REJECTED', 'Claim rejected', 'red'], ['PAID', 'Paid', 'purple']) },
    { apiName: 'approvedAmount', label: 'Approved amount', type: 'CURRENCY' },
    { apiName: 'claimAmount', label: 'Claimed amount', type: 'CURRENCY' },
    { apiName: 'claimNotes', label: 'Claim notes', type: 'TEXT' },
    { apiName: 'claimEvidence', label: 'Claim evidence', type: 'RAW_JSON' },
    { apiName: 'claimSubmittedAt', label: 'Claim submitted at', type: 'DATE_TIME' },
    { apiName: 'decisionReason', label: 'Decision reason', type: 'TEXT' },
    { apiName: 'claimDecisionReason', label: 'Claim decision reason', type: 'TEXT' },
  ],
});

registerStandardObject({
  apiName: 'partnerAsset', labelSingular: 'Partner asset', labelPlural: 'Partner assets', icon: 'folder-open', tableName: 'partner_asset', labelIdentifierField: 'name',
  description: 'Collateral shared with partners at or above a minimum tier.',
  fields: [
    { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
    { apiName: 'description', label: 'Description', type: 'TEXT' },
    { apiName: 'category', label: 'Category', type: 'TEXT' },
    { apiName: 'fileId', label: 'File', type: 'UUID' },
    { apiName: 'url', label: 'Link', type: 'TEXT' },
    { apiName: 'minTier', label: 'Minimum tier', type: 'SELECT', isNullable: false, defaultValue: 'REGISTERED', options: TIER_OPTIONS },
    { apiName: 'isPublished', label: 'Published', type: 'BOOLEAN', isNullable: false, defaultValue: true },
  ],
});
