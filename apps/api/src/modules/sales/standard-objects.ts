import type { SelectOption } from '@kasuwa/shared';
import { registerStandardObject, type StdFieldDef, type StdObjectDef } from '../../core/metadata/standard-objects';

const opt = (value: string, label: string, color: string, position: number, extra: Record<string, unknown> = {}): SelectOption =>
  ({ value, label, color, position, ...extra }) as SelectOption;

export const LEAD_SOURCES: SelectOption[] = [
  opt('WEB', 'Website', 'blue', 0), opt('FORM', 'Form', 'sky', 1), opt('PHONE', 'Phone', 'green', 2), opt('MISSED_CALL', 'Missed call', 'orange', 3),
  opt('EMAIL', 'Email', 'purple', 4), opt('WHATSAPP', 'WhatsApp', 'green', 5), opt('REFERRAL', 'Referral', 'yellow', 6), opt('EVENT', 'Event', 'pink', 7),
  opt('IMPORT', 'Import', 'gray', 8), opt('OTHER', 'Other', 'gray', 9),
];
export const LEAD_STATUSES: SelectOption[] = [
  opt('NEW', 'New', 'sky', 0), opt('WORKING', 'Working', 'blue', 1), opt('QUALIFIED', 'Qualified', 'green', 2),
  opt('UNQUALIFIED', 'Unqualified', 'gray', 3), opt('CONVERTED', 'Converted', 'purple', 4),
];
export const LEAD_RATINGS: SelectOption[] = [opt('HOT', 'Hot', 'red', 0), opt('WARM', 'Warm', 'orange', 1), opt('COLD', 'Cold', 'sky', 2)];
export const INFLUENCE_LEVELS: SelectOption[] = [opt('HIGH', 'High', 'red', 0), opt('MEDIUM', 'Medium', 'orange', 1), opt('LOW', 'Low', 'gray', 2)];
export const STAGE_TYPES: SelectOption[] = [opt('OPEN', 'Open', 'blue', 0), opt('WON', 'Won', 'green', 1), opt('LOST', 'Lost', 'red', 2)];
export const ASSIGNMENT_METHODS: SelectOption[] = [
  opt('ROUND_ROBIN', 'Round robin', 'blue', 0), opt('LOAD_BALANCED', 'Load balanced', 'green', 1),
  opt('TERRITORY', 'Territory', 'purple', 2), opt('SKILL', 'Skill', 'orange', 3),
];
export const MAPPING_TARGETS: SelectOption[] = [opt('person', 'Contact', 'blue', 0), opt('company', 'Account', 'green', 1), opt('opportunity', 'Opportunity', 'purple', 2)];

const rel = (apiName: string, label: string, targetObject: string, extra: Partial<StdFieldDef> = {}): StdFieldDef =>
  ({ apiName, label, type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject }, ...extra });
const text = (apiName: string, label: string, extra: Partial<StdFieldDef> = {}): StdFieldDef => ({ apiName, label, type: 'TEXT', ...extra });
const member = (apiName = 'ownerId', label = 'Owner'): StdFieldDef => rel(apiName, label, 'tenantMember');
const bool = (apiName: string, label: string, defaultValue: boolean): StdFieldDef => ({ apiName, label, type: 'BOOLEAN', isNullable: false, defaultValue });
const tags: StdFieldDef = { apiName: 'tagIds', label: 'Tags', type: 'ARRAY', settings: { itemType: 'UUID', targetObject: 'tag' } };

const OBJECTS: StdObjectDef[] = [
  {
    apiName: 'tag', labelSingular: 'Tag', labelPlural: 'Tags', icon: 'tag', tableName: 'tag', labelIdentifierField: 'name', programmeScoped: false,
    fields: [{ apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' }, text('color', 'Colour')],
  },
  {
    apiName: 'household', labelSingular: 'Household', labelPlural: 'Households', icon: 'home', tableName: 'household', labelIdentifierField: 'name',
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'address', label: 'Address', type: 'ADDRESS' },
      rel('primaryContactId', 'Primary contact', 'person'),
      member(),
    ],
  },
  {
    apiName: 'lead', labelSingular: 'Lead', labelPlural: 'Leads', icon: 'user-plus', tableName: 'lead', labelIdentifierField: 'name',
    fields: [
      { apiName: 'name', label: 'Name', type: 'FULL_NAME', isNullable: false, defaultValue: { firstName: '', lastName: '' } },
      text('companyName', 'Company name'),
      { apiName: 'emails', label: 'Emails', type: 'EMAILS' },
      { apiName: 'phones', label: 'Phones', type: 'PHONES' },
      { apiName: 'source', label: 'Source', type: 'SELECT', isNullable: false, defaultValue: 'OTHER', options: LEAD_SOURCES },
      { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'NEW', options: LEAD_STATUSES },
      { apiName: 'rating', label: 'Rating', type: 'SELECT', options: LEAD_RATINGS },
      member(),
      text('utmSource', 'UTM source'), text('utmMedium', 'UTM medium'), text('utmCampaign', 'UTM campaign'), text('utmTerm', 'UTM term'), text('utmContent', 'UTM content'),
      text('notes', 'Notes'),
      bool('isConverted', 'Converted', false),
      { apiName: 'convertedAt', label: 'Converted at', type: 'DATE_TIME' },
      rel('convertedPersonId', 'Converted contact', 'person'),
      rel('convertedCompanyId', 'Converted account', 'company'),
      rel('convertedOpportunityId', 'Converted opportunity', 'opportunity'),
      tags,
    ],
  },
  {
    apiName: 'pipeline', labelSingular: 'Pipeline', labelPlural: 'Pipelines', icon: 'git-branch', tableName: 'pipeline', labelIdentifierField: 'name', programmeScoped: false,
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      text('objectApiName', 'Object', { isNullable: false, defaultValue: 'opportunity' }),
      bool('isDefault', 'Default', false),
      bool('isActive', 'Active', true),
      { apiName: 'blueprintId', label: 'Blueprint', type: 'UUID' },
      text('description', 'Description'),
    ],
  },
  {
    apiName: 'pipelineStage', labelSingular: 'Pipeline stage', labelPlural: 'Pipeline stages', icon: 'columns', tableName: 'pipeline_stage', labelIdentifierField: 'name', programmeScoped: false,
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      rel('pipelineId', 'Pipeline', 'pipeline', { isNullable: false }),
      text('stageKey', 'Stage key', { isNullable: false }),
      { apiName: 'probability', label: 'Probability (%)', type: 'NUMBER', isNullable: false, defaultValue: 0 },
      { apiName: 'stageType', label: 'Type', type: 'SELECT', isNullable: false, defaultValue: 'OPEN', options: STAGE_TYPES },
      { apiName: 'rotAfterDays', label: 'Rot after (days)', type: 'NUMBER', settings: { kind: 'int' } },
      text('color', 'Colour'),
      { apiName: 'checklist', label: 'Checklist', type: 'RAW_JSON' },
      text('tips', 'Guided-selling tips'),
    ],
  },
  {
    apiName: 'contactRole', labelSingular: 'Contact role', labelPlural: 'Contact roles', icon: 'users', tableName: 'contact_role', labelIdentifierField: 'role',
    fields: [
      rel('personId', 'Contact', 'person', { isNullable: false }),
      rel('companyId', 'Account', 'company'),
      rel('opportunityId', 'Opportunity', 'opportunity'),
      text('role', 'Role'),
      { apiName: 'influence', label: 'Influence', type: 'SELECT', options: INFLUENCE_LEVELS },
      bool('isPrimary', 'Primary', false),
      rel('reportsToPersonId', 'Reports to', 'person'),
    ],
  },
  {
    apiName: 'competitor', labelSingular: 'Competitor', labelPlural: 'Competitors', icon: 'swords', tableName: 'competitor', labelIdentifierField: 'name', programmeScoped: false,
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'website', label: 'Website', type: 'LINKS' },
      text('strengths', 'Strengths'), text('weaknesses', 'Weaknesses'),
    ],
  },
  {
    apiName: 'opportunityCompetitor', labelSingular: 'Opportunity competitor', labelPlural: 'Opportunity competitors', icon: 'link', tableName: 'opportunity_competitor', labelIdentifierField: null,
    fields: [rel('opportunityId', 'Opportunity', 'opportunity', { isNullable: false }), rel('competitorId', 'Competitor', 'competitor', { isNullable: false }), text('notes', 'Notes')],
  },
  {
    apiName: 'opportunitySplit', labelSingular: 'Opportunity split', labelPlural: 'Opportunity splits', icon: 'percent', tableName: 'opportunity_split', labelIdentifierField: null,
    fields: [
      rel('opportunityId', 'Opportunity', 'opportunity', { isNullable: false }), member('memberId', 'Owner'),
      { apiName: 'percent', label: 'Percent', type: 'NUMBER', isNullable: false }, text('splitType', 'Split type', { isNullable: false, defaultValue: 'REVENUE' }),
    ],
  },
  {
    apiName: 'opportunityTeamMember', labelSingular: 'Opportunity team member', labelPlural: 'Opportunity team', icon: 'users', tableName: 'opportunity_team_member', labelIdentifierField: 'role',
    fields: [rel('opportunityId', 'Opportunity', 'opportunity', { isNullable: false }), member('memberId', 'Member'), text('role', 'Role')],
  },
  {
    apiName: 'leadAssignmentRule', labelSingular: 'Lead assignment rule', labelPlural: 'Lead assignment rules', icon: 'shuffle', tableName: 'lead_assignment_rule', labelIdentifierField: 'name', programmeScoped: false,
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      bool('isActive', 'Active', true),
      { apiName: 'criteria', label: 'Criteria', type: 'RAW_JSON' },
      { apiName: 'method', label: 'Method', type: 'SELECT', isNullable: false, defaultValue: 'ROUND_ROBIN', options: ASSIGNMENT_METHODS },
      { apiName: 'config', label: 'Config', type: 'RAW_JSON' },
      { apiName: 'lastIndex', label: 'Last assigned index', type: 'NUMBER', isNullable: false, defaultValue: 0, isSystem: true, settings: { kind: 'int' } },
    ],
  },
  {
    apiName: 'leadFieldMapping', labelSingular: 'Lead field mapping', labelPlural: 'Lead field mappings', icon: 'arrow-right-left', tableName: 'lead_field_mapping', labelIdentifierField: 'sourceField', programmeScoped: false,
    fields: [
      text('sourceField', 'Lead field', { isNullable: false }),
      { apiName: 'targetObject', label: 'Target object', type: 'SELECT', isNullable: false, options: MAPPING_TARGETS },
      text('targetField', 'Target field', { isNullable: false }),
    ],
  },
];

/** Registered once at import: the module files below import this for its side effect. */
let done = false;
export function registerSalesStandardObjects(): void {
  if (done) return;
  done = true;
  for (const o of OBJECTS) registerStandardObject(o);
}
registerSalesStandardObjects();
