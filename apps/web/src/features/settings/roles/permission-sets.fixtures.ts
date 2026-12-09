// W24-A phase 1 sample data, replaced by the API in phase 2.
import type { ObjPerm } from './roles-page';
import type { RuleObject } from './rule-builder';
import type { FixtureVariant } from '../fixture-data';

/** Mirrors GET /permission-sets (PermissionSetsService.present) plus the object grants, which phase 2 adds to the list response. */
export type PermissionSet = {
  id: string; label: string; description: string | null; flags: string[];
  canReadAll: boolean; canCreateAll: boolean; canUpdateAll: boolean; canSoftDeleteAll: boolean; canDestroyAll: boolean;
  objectPermissions: ObjPerm[];
  /** Phase 2: needs a small additive field on the list response. */
  memberCount: number;
};

export type PermissionSetsData = { sets: PermissionSet[]; objects: RuleObject[]; flagNames: string[] };

const o = (key: string, label: string): RuleObject => ({ id: `obj-${key}`, apiName: key, labelPlural: label });
export const FIXTURE_OBJECTS: RuleObject[] = [
  o('lead', 'Leads'), o('person', 'Contacts'), o('company', 'Accounts'), o('opportunity', 'Deals'), o('quote', 'Quotes'),
  o('conversation', 'Conversations'), o('call', 'Calls'), o('ticket', 'Tickets'), o('invoice', 'Invoices'), o('payment', 'Payments'),
  o('purchaseOrder', 'Purchase orders'), o('salesOrder', 'Sales orders'), o('campaign', 'Campaigns'),
];
export const FIXTURE_FLAGS = ['EXPORT_CSV', 'IMPORT_CSV', 'UPLOAD_FILE', 'DOWNLOAD_FILE', 'RECORDING_PLAYBACK', 'RECORDING_DOWNLOAD', 'FORECAST_ADJUST', 'PAYMENT_LINK_CREATE', 'BILLING', 'ROLES'];

const grant = (key: string, p: Partial<ObjPerm>): ObjPerm => ({ objectId: `obj-${key}`, canRead: null, canCreate: null, canUpdate: null, canSoftDelete: null, canDestroy: null, ...p });
const none = { canReadAll: false, canCreateAll: false, canUpdateAll: false, canSoftDeleteAll: false, canDestroyAll: false };

export const FIXTURE_SETS: PermissionSet[] = [
  {
    id: 'ps-finance', label: 'Finance approvers', description: 'Collections team: raise payment links and export the invoice register.', memberCount: 4,
    flags: ['PAYMENT_LINK_CREATE', 'EXPORT_CSV'], ...none, canReadAll: true,
    objectPermissions: [grant('invoice', { canRead: true, canCreate: true, canUpdate: true }), grant('payment', { canRead: true, canCreate: true }), grant('purchaseOrder', { canRead: true })],
  },
  {
    id: 'ps-service', label: 'Service supervisors', description: 'Review call recordings and close or reopen tickets for the Lagos desk.', memberCount: 6,
    flags: ['RECORDING_PLAYBACK', 'RECORDING_DOWNLOAD'], ...none,
    objectPermissions: [grant('ticket', { canRead: true, canUpdate: true, canSoftDelete: true }), grant('conversation', { canRead: true }), grant('call', { canRead: true })],
  },
  {
    id: 'ps-forecast', label: 'Forecast adjusters', description: null, memberCount: 2,
    flags: ['FORECAST_ADJUST'], ...none,
    objectPermissions: [grant('opportunity', { canRead: true, canUpdate: true })],
  },
];

export const permissionSetsFixture = (v: FixtureVariant): PermissionSetsData => ({ sets: v === 'empty' ? [] : FIXTURE_SETS, objects: FIXTURE_OBJECTS, flagNames: FIXTURE_FLAGS });
