import type { ObjectMeta } from '../../common/records-gateway';
import { isImportable } from '../field-values';
import type { ColumnMapping } from '../import-engine';

/**
 * Column-mapping presets for Zoho exports.
 *
 * HONESTY NOTE: none of these header names were checked against a real export file. They come from Zoho's UI field
 * labels as we know them (and, for Zoho CRM, the usual API-name spelling). Zoho's own help pages do not publish the
 * header row of an export, and a CRM export can use labels or API names depending on how it was produced. Every entry
 * therefore carries `verification: 'unverified'` unless a Zoho help page names the label. The importer shows the matched
 * and unmatched headers so the person migrating can fix the mapping against their real file before running it.
 * To verify: export a few rows from the client's Zoho, then compare with the `headers` below (see docs/MIGRATION.md).
 */
export type Verification = 'unverified' | 'help-docs';

export type PresetColumn = {
  /** Header spellings to match (case, spaces, underscores and hyphens are ignored). First is the one we expect. */
  headers: string[];
  /** Kasuwa field path, e.g. `name.firstName`. */
  target: string;
  verification: Verification;
  note?: string;
};

export type ZohoPreset = {
  id: string;
  label: string;
  /** Kasuwa object the file is imported into. */
  object: 'lead' | 'person' | 'company' | 'opportunity' | 'ticket';
  source: 'zoho-crm' | 'zoho-desk' | 'zoho-campaigns';
  columns: PresetColumn[];
  /** Zoho columns that matter but have no Kasuwa field; shown to the user so nothing is dropped silently. */
  unmappedNotes: { headers: string[]; note: string }[];
};

const u = (headers: string[], target: string, note?: string): PresetColumn => ({ headers, target, verification: 'unverified', note });

const CRM_ADDRESS = (prefix: string, aliases: string[] = [prefix]): PresetColumn[] => [
  u(aliases.map((a) => `${a} Street`), 'address.street1'),
  u(aliases.map((a) => `${a} City`), 'address.city'),
  u(aliases.map((a) => `${a} State`), 'address.state'),
  u(aliases.map((a) => `${a} Code`).concat(aliases.map((a) => `${a} Zip Code`)), 'address.postcode'),
  u(aliases.map((a) => `${a} Country`), 'address.country'),
];

const PERSON_COLUMNS: PresetColumn[] = [
  u(['First Name'], 'name.firstName'),
  u(['Last Name'], 'name.lastName'),
  u(['Email'], 'emails.primaryEmail'),
  u(['Secondary Email'], 'emails.additionalEmails', 'Added as an extra address on the contact.'),
  u(['Phone'], 'phones.primaryPhoneNumber'),
  u(['Mobile'], 'phones.primaryPhoneNumber', 'Used only when no Phone column is present; a file with both keeps Phone.'),
  u(['Title', 'Job Title'], 'jobTitle'),
  u(['Account Name', 'Company'], 'companyId', 'Matched to an existing account by exact name, so import Accounts first.'),
];

export const ZOHO_PRESETS: ZohoPreset[] = [
  {
    id: 'zoho-crm-leads', label: 'Zoho CRM: Leads', object: 'lead', source: 'zoho-crm',
    columns: [
      u(['First Name'], 'name.firstName'), u(['Last Name'], 'name.lastName'),
      u(['Email'], 'emails.primaryEmail'), u(['Phone', 'Mobile'], 'phones.primaryPhoneNumber'),
      u(['Lead Source'], 'source', 'Select options must already exist in Kasuwa under the same label or the row is rejected.'),
      u(['Lead Status'], 'status', 'Same option rule as Lead Source.'),
      u(['Rating'], 'rating'),
    ],
    unmappedNotes: [
      { headers: ['Company', 'Annual Revenue', 'No. of Employees', 'Industry'], note: 'Leads have no company fields in Kasuwa: create custom fields first if you need them, then map by hand.' },
      { headers: ['Email Opt Out'], note: 'Opt-outs are not a field. Import them as suppression data (kind "CRM email opt-out"), do not skip this.' },
    ],
  },
  {
    id: 'zoho-crm-contacts', label: 'Zoho CRM: Contacts', object: 'person', source: 'zoho-crm',
    columns: [...PERSON_COLUMNS, ...CRM_ADDRESS('Mailing')],
    unmappedNotes: [
      { headers: ['Email Opt Out'], note: 'Opt-outs are not a field. Import them as suppression data (kind "CRM email opt-out") before the contacts.' },
      { headers: ['Contact Owner', 'Lead Source', 'Department', 'Description'], note: 'No default mapping: owners are workspace members (map by hand), others need custom fields.' },
    ],
  },
  {
    id: 'zoho-crm-accounts', label: 'Zoho CRM: Accounts', object: 'company', source: 'zoho-crm',
    columns: [
      u(['Account Name'], 'name'), u(['Website'], 'domainName.primaryLinkUrl'), u(['Employees', 'No. of Employees'], 'employees'),
      u(['Annual Revenue'], 'annualRecurringRevenue'), ...CRM_ADDRESS('Billing'),
    ],
    unmappedNotes: [
      { headers: ['Parent Account'], note: 'Import accounts first, then run a second pass to set parent accounts (relations are matched by name against existing records).' },
      { headers: ['Account Owner', 'Industry', 'Account Type', 'Ownership'], note: 'No default mapping.' },
    ],
  },
  {
    id: 'zoho-crm-deals', label: 'Zoho CRM: Deals', object: 'opportunity', source: 'zoho-crm',
    columns: [
      u(['Deal Name'], 'name'), u(['Amount'], 'amount'), u(['Closing Date'], 'closeDate'),
      u(['Stage'], 'stage', 'Zoho stage names must match a Kasuwa stage label, otherwise the row is rejected and listed in the rejected file.'),
      u(['Account Name'], 'companyId', 'Matched by exact account name: import Accounts first.'),
      u(['Contact Name'], 'pointOfContactId', 'Matched by the contact label (full name): import Contacts first.'),
    ],
    unmappedNotes: [{ headers: ['Deal Owner', 'Pipeline', 'Type', 'Next Step', 'Lead Source'], note: 'No default mapping.' }],
  },
  {
    id: 'zoho-desk-tickets', label: 'Zoho Desk: Tickets', object: 'ticket', source: 'zoho-desk',
    columns: [
      u(['Subject'], 'subject'), u(['Description'], 'description'),
      u(['Status'], 'status', 'Desk statuses must match a Kasuwa ticket status.'),
      u(['Priority'], 'priority'), u(['Classification', 'Type'], 'ticketType'), u(['Channel'], 'channel'),
      u(['Email', 'Contact Email'], 'requesterEmail'),
      u(['Contact Name'], 'contactId', 'Matched by contact label: import Contacts first.'),
      u(['Account Name'], 'accountId', 'Matched by exact account name: import Accounts first.'),
    ],
    unmappedNotes: [
      { headers: ['Ticket Id', 'Ticket Owner', 'Created Time', 'Closed Time', 'Due Date'], note: 'Ticket numbers are assigned by Kasuwa; Desk ids are not kept. Timestamps are not backdated.' },
      { headers: ['Thread', 'Comments', 'Attachments'], note: 'Conversation history and attachments are not in a ticket list export; they need Desk API export (out of scope here).' },
    ],
  },
  {
    id: 'zoho-campaigns-contacts', label: 'Zoho Campaigns: Contacts (all or by mailing list)', object: 'person', source: 'zoho-campaigns',
    columns: [
      u(['First Name'], 'name.firstName'), u(['Last Name'], 'name.lastName'),
      u(['Contact Email', 'Email', 'Email Address'], 'emails.primaryEmail'),
      u(['Phone', 'Mobile'], 'phones.primaryPhoneNumber'), u(['Company Name', 'Company'], 'companyId'), u(['City'], 'city'),
    ],
    unmappedNotes: [
      { headers: ['Contact Status', 'Unsubscribed Time', 'Bounce Type'], note: 'Do not load opt-outs as contacts: import the unsubscribed / bounced / spam lists on the Suppression tab so they block email.' },
    ],
  },
];

const norm = (s: string) => s.toLowerCase().replace(/[_\-\s]+/g, ' ').trim();

export type PresetMatch = { header: string; column: number; target: string; verification: Verification; note?: string };
export type PresetResult = { presetId: string; mapping: ColumnMapping[]; matched: PresetMatch[]; unmatchedHeaders: string[]; missingTargets: string[]; unmappedNotes: ZohoPreset['unmappedNotes']; allUnverified: boolean };

export function listPresets(object?: string) {
  return ZOHO_PRESETS.filter((p) => !object || p.object === object).map((p) => ({ id: p.id, label: p.label, object: p.object, source: p.source, columns: p.columns.length, unverified: p.columns.filter((c) => c.verification === 'unverified').length }));
}

/** Maps the headers of an uploaded file with a preset. Targets the workspace does not have (or cannot import) are reported, never silently invented. */
export function applyZohoPreset(presetId: string, headers: string[], obj: ObjectMeta): PresetResult {
  const preset = ZOHO_PRESETS.find((p) => p.id === presetId);
  if (!preset) throw new Error(`Unknown preset "${presetId}"`);
  const importable = new Set(obj.fields.filter(isImportable).map((f) => f.apiName));
  const used = new Set<string>();
  const matched: PresetMatch[] = [];
  const mapping: ColumnMapping[] = headers.map((h, column) => ({ column, target: null }));
  const missingTargets: string[] = [];
  const claimed = new Set<number>();
  // Earlier preset columns win, so "Phone" beats "Mobile" when both exist.
  for (const pc of preset.columns) {
    const root = pc.target.split('.')[0]!;
    if (!importable.has(root)) {
      if (!missingTargets.includes(pc.target)) missingTargets.push(pc.target);
      continue;
    }
    if (used.has(pc.target)) continue;
    const want = new Set(pc.headers.map(norm));
    const column = headers.findIndex((h, i) => !claimed.has(i) && want.has(norm(h)));
    if (column < 0) continue;
    if (pc.target === 'phones.primaryPhoneNumber' && used.has(pc.target)) continue;
    used.add(pc.target);
    claimed.add(column);
    mapping[column] = { column, target: pc.target };
    matched.push({ header: headers[column]!, column, target: pc.target, verification: pc.verification, note: pc.note });
  }
  const unmatchedHeaders = headers.filter((_, i) => !claimed.has(i));
  return { presetId, mapping, matched, unmatchedHeaders, missingTargets, unmappedNotes: preset.unmappedNotes, allUnverified: preset.columns.every((c) => c.verification === 'unverified') };
}
