import type { SelectOption } from '@kasuwa/shared';
import { registerStandardObject, type StdFieldDef } from '../../core/metadata/standard-objects';

const opts = (...items: [string, string, string?][]): SelectOption[] => items.map(([value, label, color], position) => ({ value, label, color: color ?? 'gray', position }));
const text = (apiName: string, label: string, extra: Partial<StdFieldDef> = {}): StdFieldDef => ({ apiName, label, type: 'TEXT', ...extra });
const name = (): StdFieldDef => text('name', 'Name', { isNullable: false, defaultValue: '' });
const status = (list: SelectOption[], def: string): StdFieldDef => ({ apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: def, options: list });

let done = false;
/** Registers the marketing standard objects (idempotent: several module graphs import this file in tests). */
export function registerMarketingObjects(): void {
  if (done) return;
  done = true;

  registerStandardObject({
    apiName: 'segment', labelSingular: 'Segment', labelPlural: 'Segments', icon: 'filter', tableName: 'segment', labelIdentifierField: 'name',
    description: 'A dynamic audience defined by rules over contacts or leads.',
    fields: [
      name(), text('description', 'Description'),
      { apiName: 'objectType', label: 'Object', type: 'SELECT', isNullable: false, defaultValue: 'person', options: opts(['person', 'Contact', 'blue'], ['lead', 'Lead', 'purple']) },
      { apiName: 'rules', label: 'Rules', type: 'RAW_JSON' },
      { apiName: 'mode', label: 'Refresh mode', type: 'SELECT', isNullable: false, defaultValue: 'live', options: opts(['live', 'Live', 'green'], ['scheduled', 'Scheduled', 'blue'], ['static', 'Static', 'gray']) },
      { apiName: 'refreshMinutes', label: 'Refresh every (minutes)', type: 'NUMBER', settings: { kind: 'int' }, defaultValue: 60 },
      { apiName: 'lastMaterialisedAt', label: 'Last refreshed', type: 'DATE_TIME' },
      { apiName: 'memberCount', label: 'Members', type: 'NUMBER', settings: { kind: 'int' }, defaultValue: 0 },
      { apiName: 'contactableCount', label: 'Contactable', type: 'NUMBER', settings: { kind: 'int' }, defaultValue: 0 },
    ],
  });

  registerStandardObject({
    apiName: 'journey', labelSingular: 'Journey', labelPlural: 'Journeys', icon: 'route', tableName: 'journey', labelIdentifierField: 'name',
    description: 'A nurture flow that enrols contacts and walks them through steps.',
    fields: [
      name(), text('description', 'Description'),
      status(opts(['draft', 'Draft'], ['active', 'Active', 'green'], ['paused', 'Paused', 'orange'], ['archived', 'Archived', 'gray']), 'draft'),
      { apiName: 'entry', label: 'Entry', type: 'RAW_JSON' },
      { apiName: 'definition', label: 'Definition', type: 'RAW_JSON' },
      { apiName: 'goal', label: 'Goal', type: 'RAW_JSON' },
      { apiName: 'exitCriteria', label: 'Exit criteria', type: 'RAW_JSON' },
      { apiName: 'allowReenrol', label: 'Allow re-enrolment', type: 'BOOLEAN', isNullable: false, defaultValue: false },
    ],
  });

  registerStandardObject({
    apiName: 'marketingForm', labelSingular: 'Form', labelPlural: 'Forms', icon: 'clipboard-list', tableName: 'marketing_form', labelIdentifierField: 'name',
    description: 'A web form whose submissions become leads or contacts.',
    fields: [
      name(), text('slug', 'Slug', { isNullable: false, defaultValue: '' }),
      status(opts(['draft', 'Draft'], ['published', 'Published', 'green'], ['archived', 'Archived', 'gray']), 'draft'),
      { apiName: 'target', label: 'Creates', type: 'SELECT', isNullable: false, defaultValue: 'lead', options: opts(['lead', 'Lead', 'purple'], ['contact', 'Contact', 'blue']) },
      { apiName: 'fields', label: 'Fields', type: 'RAW_JSON' },
      { apiName: 'settings', label: 'Settings', type: 'RAW_JSON' },
      { apiName: 'submitCount', label: 'Submissions', type: 'NUMBER', settings: { kind: 'int' }, defaultValue: 0 },
    ],
  });

  registerStandardObject({
    apiName: 'landingPage', labelSingular: 'Landing page', labelPlural: 'Landing pages', icon: 'layout-template', tableName: 'landing_page', labelIdentifierField: 'name',
    fields: [
      name(), text('slug', 'Slug', { isNullable: false, defaultValue: '' }), text('title', 'Page title', { isNullable: false, defaultValue: '' }),
      status(opts(['draft', 'Draft'], ['published', 'Published', 'green'], ['archived', 'Archived', 'gray']), 'draft'),
      { apiName: 'blocks', label: 'Blocks', type: 'RAW_JSON' },
      { apiName: 'formId', label: 'Form', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'marketingForm' } },
      { apiName: 'viewCount', label: 'Views', type: 'NUMBER', settings: { kind: 'int' }, defaultValue: 0 },
    ],
  });

  registerStandardObject({
    apiName: 'marketingEvent', labelSingular: 'Event', labelPlural: 'Events', icon: 'calendar-days', tableName: 'marketing_event', labelIdentifierField: 'name',
    description: 'An in-person or online marketing event with registrations and attendance.',
    fields: [
      name(),
      { apiName: 'kind', label: 'Type', type: 'SELECT', isNullable: false, defaultValue: 'in_person', options: opts(['in_person', 'In person', 'blue'], ['online', 'Online', 'purple']) },
      status(opts(['planned', 'Planned'], ['open', 'Registration open', 'green'], ['closed', 'Closed', 'orange'], ['completed', 'Completed', 'blue'], ['cancelled', 'Cancelled', 'red']), 'planned'),
      { apiName: 'startsAt', label: 'Starts', type: 'DATE_TIME' }, { apiName: 'endsAt', label: 'Ends', type: 'DATE_TIME' },
      text('location', 'Location'), text('joinUrl', 'Join link'),
      { apiName: 'capacity', label: 'Capacity', type: 'NUMBER', settings: { kind: 'int' } },
      { apiName: 'formId', label: 'Registration form', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'marketingForm' } },
      text('hostName', 'Host'), { apiName: 'registrationClosesAt', label: 'Registration closes', type: 'DATE_TIME' },
    ],
  });

  registerStandardObject({
    apiName: 'eventRegistration', labelSingular: 'Registration', labelPlural: 'Registrations', icon: 'ticket', tableName: 'event_registration', labelIdentifierField: 'fullName',
    fields: [
      { apiName: 'eventId', label: 'Event', type: 'RELATION', isNullable: false, relation: { kind: 'MANY_TO_ONE', targetObject: 'marketingEvent' } },
      { apiName: 'personId', label: 'Contact', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'person' } },
      text('email', 'Email', { isNullable: false, defaultValue: '' }), text('fullName', 'Name', { isNullable: false, defaultValue: '' }),
      status(opts(['registered', 'Registered', 'blue'], ['confirmed', 'Confirmed', 'green'], ['attended', 'Attended', 'green'], ['no_show', 'No-show', 'orange'], ['declined', "Can't make it", 'red'], ['cancelled', 'Cancelled', 'red']), 'registered'),
      text('channel', 'Registered via'), text('source', 'Source'),
      { apiName: 'checkedInAt', label: 'Checked in', type: 'DATE_TIME' },
    ],
  });

  registerStandardObject({
    apiName: 'sequence', labelSingular: 'Sequence', labelPlural: 'Sequences', icon: 'list-ordered', tableName: 'sequence', labelIdentifierField: 'name',
    description: 'A multichannel sales cadence.',
    fields: [
      name(),
      status(opts(['draft', 'Draft'], ['active', 'Active', 'green'], ['paused', 'Paused', 'orange'], ['archived', 'Archived', 'gray']), 'draft'),
      { apiName: 'steps', label: 'Steps', type: 'RAW_JSON' },
      { apiName: 'settings', label: 'Settings', type: 'RAW_JSON' },
    ],
  });
}
