// W24-A phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../fixture-data';

/** Mirrors GET /access/paths: AccessService.listPaths. */
export type AccessPath = { id: string; objectId: string; label: string; chain: { fromField: string; toObject: string }[] };
/** One row per object from GET /metadata/objects; `isPrivate` is object_metadata.is_private (PUT /access/objects/:id/private). */
export type AccessObject = { id: string; apiName: string; labelPlural: string; isPrivate: boolean };
export type RecordAccessData = { paths: AccessPath[]; objects: AccessObject[] };

const obj = (apiName: string, labelPlural: string, isPrivate = false): AccessObject => ({ id: `obj-${apiName}`, apiName, labelPlural, isPrivate });

export const ACCESS_OBJECTS: AccessObject[] = [
  obj('lead', 'Leads'), obj('person', 'Contacts'), obj('company', 'Accounts'), obj('opportunity', 'Deals', true), obj('quote', 'Quotes', true),
  obj('invoice', 'Invoices', true), obj('payment', 'Payments', true), obj('ticket', 'Tickets'), obj('conversation', 'Conversations'), obj('purchaseOrder', 'Purchase orders'),
];

export const ACCESS_PATHS: AccessPath[] = [
  { id: 'ap-quote', objectId: 'obj-quote', label: 'Quotes follow the deal', chain: [{ fromField: 'opportunityId', toObject: 'opportunity' }] },
  { id: 'ap-invoice', objectId: 'obj-invoice', label: 'Invoices follow the account owner', chain: [{ fromField: 'companyId', toObject: 'company' }] },
  { id: 'ap-payment', objectId: 'obj-payment', label: 'Payments follow the invoice, then the account', chain: [{ fromField: 'invoiceId', toObject: 'invoice' }, { fromField: 'companyId', toObject: 'company' }] },
];

export const recordAccessFixture = (v: FixtureVariant): RecordAccessData => (v === 'empty'
  ? { paths: [], objects: ACCESS_OBJECTS.map((o) => ({ ...o, isPrivate: false })) }
  : { paths: ACCESS_PATHS, objects: ACCESS_OBJECTS });
