import type { FieldType, SelectOption } from '@kasuwa/shared';

export type StdFieldDef = {
  apiName: string;
  label: string;
  type: FieldType;
  isNullable?: boolean;
  isUnique?: boolean;
  isSystem?: boolean;
  icon?: string;
  description?: string;
  defaultValue?: unknown;
  options?: SelectOption[];
  settings?: Record<string, unknown>;
  relation?: { kind: 'MANY_TO_ONE'; targetObject: string; onDelete?: 'SET_NULL' | 'RESTRICT' };
  /** Real column name when it differs from snake_case(apiName). */
  column?: string;
};

export type StdObjectDef = {
  apiName: string;
  labelSingular: string;
  labelPlural: string;
  icon: string;
  tableName: string;
  labelIdentifierField: string | null;
  programmeScoped?: boolean;
  description?: string;
  fields: StdFieldDef[];
};

/** Present on every table-backed and generic object. Clients cannot write the read-only ones (see records engine). */
export const BASE_FIELDS: StdFieldDef[] = [
  { apiName: 'id', label: 'Id', type: 'UUID', isSystem: true, isNullable: false },
  { apiName: 'programmeId', label: 'Programme', type: 'UUID', isSystem: true },
  { apiName: 'position', label: 'Position', type: 'POSITION', isSystem: true, isNullable: false },
  { apiName: 'createdBy', label: 'Created by', type: 'ACTOR', isSystem: true, isNullable: false },
  { apiName: 'updatedBy', label: 'Updated by', type: 'ACTOR', isSystem: true, isNullable: false },
  { apiName: 'createdAt', label: 'Created at', type: 'DATE_TIME', isSystem: true, isNullable: false },
  { apiName: 'updatedAt', label: 'Updated at', type: 'DATE_TIME', isSystem: true, isNullable: false },
  { apiName: 'deletedAt', label: 'Deleted at', type: 'DATE_TIME', isSystem: true },
];

/** System fields a client may never set directly (position and programmeId are the only writable ones). */
export const READONLY_SYSTEM_FIELDS = new Set(['id', 'createdBy', 'updatedBy', 'createdAt', 'updatedAt', 'deletedAt']);

export const OPPORTUNITY_STAGES: SelectOption[] = [
  { value: 'QUALIFICATION', label: 'Qualification', color: 'sky', position: 0, probability: 10 },
  { value: 'DISCOVERY', label: 'Discovery', color: 'blue', position: 1, probability: 25 },
  { value: 'PROPOSAL', label: 'Proposal', color: 'purple', position: 2, probability: 50 },
  { value: 'NEGOTIATION', label: 'Negotiation', color: 'orange', position: 3, probability: 75 },
  { value: 'WON', label: 'Won', color: 'green', position: 4, probability: 100 },
  { value: 'LOST', label: 'Lost', color: 'red', position: 5, probability: 0 },
];

export const ACCOUNT_TYPES: SelectOption[] = [
  { value: 'B2B', label: 'Business (B2B)', color: 'blue', position: 0 },
  { value: 'B2C', label: 'Consumer (B2C)', color: 'green', position: 1 },
];

export const WIN_LOSS_REASONS: SelectOption[] = [
  { value: 'PRICE', label: 'Price', color: 'orange', position: 0 },
  { value: 'COMPETITOR', label: 'Went with a competitor', color: 'red', position: 1 },
  { value: 'NO_DECISION', label: 'No decision', color: 'gray', position: 2 },
  { value: 'TIMING', label: 'Timing', color: 'yellow', position: 3 },
  { value: 'FEATURES', label: 'Product fit', color: 'purple', position: 4 },
  { value: 'RELATIONSHIP', label: 'Relationship', color: 'sky', position: 5 },
  { value: 'OTHER', label: 'Other', color: 'gray', position: 6 },
];

const TAG_DESC = 'Ids of tenant-wide tag records.';
const TAG_SETTINGS = { itemType: 'UUID', targetObject: 'tag' };

/** Languages a contact can prefer. Codes are BCP 47 primary subtags, the same ones the workspace languages use. */
export const PREFERRED_LANGUAGES: SelectOption[] = [
  { value: 'en', label: 'English', color: 'blue', position: 0 },
  { value: 'fr', label: 'French', color: 'purple', position: 1 },
  { value: 'pcm', label: 'Nigerian Pidgin', color: 'green', position: 2 },
  { value: 'yo', label: 'Yoruba', color: 'orange', position: 3 },
  { value: 'ha', label: 'Hausa', color: 'yellow', position: 4 },
  { value: 'ig', label: 'Igbo', color: 'red', position: 5 },
  { value: 'ar', label: 'Arabic', color: 'gray', position: 6 },
  { value: 'pt', label: 'Portuguese', color: 'pink', position: 7 },
  { value: 'es', label: 'Spanish', color: 'turquoise', position: 8 },
  { value: 'sw', label: 'Swahili', color: 'sky', position: 9 },
];

export const TASK_STATUSES: SelectOption[] = [
  { value: 'TODO', label: 'To do', color: 'gray', position: 0 },
  { value: 'IN_PROGRESS', label: 'In progress', color: 'blue', position: 1 },
  { value: 'DONE', label: 'Done', color: 'green', position: 2 },
];

const owner = (): StdFieldDef => ({
  apiName: 'ownerId', label: 'Owner', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' },
});

/**
 * Standard objects shipped as system metadata for every tenant. Other streams add theirs with
 * `registerStandardObject()` (and a migration for the table); `MetadataService.syncStandardObjects` upserts them.
 */
const STANDARD_OBJECTS: StdObjectDef[] = [
  {
    apiName: 'company', labelSingular: 'Account', labelPlural: 'Accounts', icon: 'building', tableName: 'company', labelIdentifierField: 'name',
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'domainName', label: 'Website', type: 'LINKS' },
      { apiName: 'employees', label: 'Employees', type: 'NUMBER', settings: { kind: 'int' } },
      { apiName: 'address', label: 'Address', type: 'ADDRESS' },
      { apiName: 'annualRecurringRevenue', label: 'ARR', type: 'CURRENCY' },
      { apiName: 'linkedinLink', label: 'LinkedIn', type: 'LINKS' },
      { apiName: 'idealCustomerProfile', label: 'Ideal customer profile', type: 'BOOLEAN', isNullable: false, defaultValue: false },
      owner(),
      { apiName: 'accountType', label: 'Account type', type: 'SELECT', isNullable: false, defaultValue: 'B2B', options: ACCOUNT_TYPES },
      { apiName: 'parentAccountId', label: 'Parent account', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } },
      { apiName: 'tagIds', label: 'Tags', type: 'ARRAY', description: TAG_DESC, settings: TAG_SETTINGS },
    ],
  },
  {
    apiName: 'person', labelSingular: 'Contact', labelPlural: 'Contacts', icon: 'user', tableName: 'person', labelIdentifierField: 'name',
    fields: [
      { apiName: 'name', label: 'Name', type: 'FULL_NAME', isNullable: false, defaultValue: { firstName: '', lastName: '' } },
      { apiName: 'emails', label: 'Emails', type: 'EMAILS' },
      { apiName: 'phones', label: 'Phones', type: 'PHONES' },
      { apiName: 'jobTitle', label: 'Job title', type: 'TEXT' },
      { apiName: 'city', label: 'City', type: 'TEXT' },
      { apiName: 'linkedinLink', label: 'LinkedIn', type: 'LINKS' },
      { apiName: 'companyId', label: 'Account', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } },
      owner(),
      { apiName: 'householdId', label: 'Household', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'household' } },
      { apiName: 'vip', label: 'VIP', type: 'BOOLEAN', isNullable: false, defaultValue: false },
      { apiName: 'preferredLanguage', label: 'Preferred language', type: 'SELECT', options: PREFERRED_LANGUAGES },
      { apiName: 'address', label: 'Address', type: 'ADDRESS' },
      { apiName: 'namePronunciation', label: 'Name pronunciation', type: 'TEXT', description: 'How to say the name, shown to agents on calls.' },
      { apiName: 'tagIds', label: 'Tags', type: 'ARRAY', description: TAG_DESC, settings: TAG_SETTINGS },
    ],
  },
  {
    apiName: 'opportunity', labelSingular: 'Deal', labelPlural: 'Deals', icon: 'target', tableName: 'opportunity', labelIdentifierField: 'name',
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'amount', label: 'Amount', type: 'CURRENCY' },
      { apiName: 'closeDate', label: 'Close date', type: 'DATE' },
      { apiName: 'stage', label: 'Stage', type: 'SELECT', isNullable: false, defaultValue: 'QUALIFICATION', options: OPPORTUNITY_STAGES },
      { apiName: 'companyId', label: 'Company', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } },
      { apiName: 'pointOfContactId', label: 'Point of contact', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'person' } },
      owner(),
      { apiName: 'pipelineId', label: 'Pipeline', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'pipeline' } },
      { apiName: 'probability', label: 'Probability (%)', type: 'NUMBER', description: 'Set from the pipeline stage on every stage change.' },
      { apiName: 'weightedAmount', label: 'Weighted amount', type: 'CURRENCY', description: 'Amount x probability.' },
      { apiName: 'stageEnteredAt', label: 'Stage entered at', type: 'DATE_TIME' },
      { apiName: 'isRotting', label: 'Rotting', type: 'BOOLEAN', isNullable: false, defaultValue: false },
      { apiName: 'rottingSince', label: 'Rotting since', type: 'DATE_TIME' },
      { apiName: 'winLossReason', label: 'Win/loss reason', type: 'SELECT', options: WIN_LOSS_REASONS },
      { apiName: 'sourceLeadId', label: 'Source lead', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'lead' } },
      { apiName: 'tagIds', label: 'Tags', type: 'ARRAY', description: TAG_DESC, settings: TAG_SETTINGS },
    ],
  },
  {
    apiName: 'note', labelSingular: 'Note', labelPlural: 'Notes', icon: 'notebook', tableName: 'note', labelIdentifierField: 'title',
    fields: [
      { apiName: 'title', label: 'Title', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'body', label: 'Body', type: 'RICH_TEXT' },
    ],
  },
  {
    apiName: 'noteTarget', labelSingular: 'Note target', labelPlural: 'Note targets', icon: 'link', tableName: 'note_target', labelIdentifierField: null,
    description: 'Links a note to any record.',
    fields: [
      { apiName: 'noteId', label: 'Note', type: 'RELATION', isNullable: false, relation: { kind: 'MANY_TO_ONE', targetObject: 'note', onDelete: 'RESTRICT' } },
      { apiName: 'targetObject', label: 'Target object', type: 'TEXT', isNullable: false },
      { apiName: 'targetId', label: 'Target record', type: 'UUID', isNullable: false },
    ],
  },
  {
    apiName: 'task', labelSingular: 'Task', labelPlural: 'Tasks', icon: 'check-square', tableName: 'task', labelIdentifierField: 'title',
    fields: [
      { apiName: 'title', label: 'Title', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'body', label: 'Body', type: 'RICH_TEXT' },
      { apiName: 'dueAt', label: 'Due', type: 'DATE_TIME' },
      { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'TODO', options: TASK_STATUSES },
      { apiName: 'assigneeId', label: 'Assignee', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' } },
    ],
  },
  {
    apiName: 'taskTarget', labelSingular: 'Task target', labelPlural: 'Task targets', icon: 'link', tableName: 'task_target', labelIdentifierField: null,
    description: 'Links a task to any record.',
    fields: [
      { apiName: 'taskId', label: 'Task', type: 'RELATION', isNullable: false, relation: { kind: 'MANY_TO_ONE', targetObject: 'task', onDelete: 'RESTRICT' } },
      { apiName: 'targetObject', label: 'Target object', type: 'TEXT', isNullable: false },
      { apiName: 'targetId', label: 'Target record', type: 'UUID', isNullable: false },
    ],
  },
  {
    apiName: 'attachment', labelSingular: 'Attachment', labelPlural: 'Attachments', icon: 'paperclip', tableName: 'attachment', labelIdentifierField: 'name',
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'fullPath', label: 'Path', type: 'TEXT' },
      { apiName: 'fileCategory', label: 'Category', type: 'TEXT' },
      { apiName: 'fileType', label: 'MIME type', type: 'TEXT' },
      { apiName: 'fileSize', label: 'Size (bytes)', type: 'NUMBER', settings: { kind: 'bigint' } },
      { apiName: 'targetObject', label: 'Target object', type: 'TEXT' },
      { apiName: 'targetId', label: 'Target record', type: 'UUID' },
    ],
  },
  {
    apiName: 'timelineActivity', labelSingular: 'Timeline activity', labelPlural: 'Timeline activities', icon: 'activity', tableName: 'timeline_activity', labelIdentifierField: 'name',
    fields: [
      { apiName: 'name', label: 'Event', type: 'TEXT', isNullable: false },
      { apiName: 'properties', label: 'Properties', type: 'RAW_JSON' },
      { apiName: 'happenedAt', label: 'Happened at', type: 'DATE_TIME' },
      { apiName: 'targetObject', label: 'Target object', type: 'TEXT' },
      { apiName: 'targetId', label: 'Target record', type: 'UUID' },
      { apiName: 'linkedObject', label: 'Linked object', type: 'TEXT' },
      { apiName: 'linkedId', label: 'Linked record', type: 'UUID' },
      { apiName: 'linkedCachedName', label: 'Linked record name', type: 'TEXT' },
    ],
  },
];

const registry: StdObjectDef[] = [...STANDARD_OBJECTS];

/** Extension point: other streams register their standard objects at module load. */
export function registerStandardObject(def: StdObjectDef): void {
  if (registry.some((o) => o.apiName === def.apiName)) throw new Error(`Standard object "${def.apiName}" already registered`);
  registry.push(def);
}

export const standardObjects = (): readonly StdObjectDef[] => registry;
