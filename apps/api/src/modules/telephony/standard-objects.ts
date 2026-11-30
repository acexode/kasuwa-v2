import { registerStandardObject } from '../../core/metadata/standard-objects';

export const CALL_DIRECTIONS = [
  { value: 'INBOUND', label: 'Inbound', color: 'blue', position: 0 },
  { value: 'OUTBOUND', label: 'Outbound', color: 'purple', position: 1 },
];
export const CALL_STATUSES = [
  { value: 'RINGING', label: 'Ringing', color: 'yellow', position: 0 },
  { value: 'ANSWERED', label: 'Answered', color: 'green', position: 1 },
  { value: 'ENDED', label: 'Ended', color: 'gray', position: 2 },
  { value: 'MISSED', label: 'Missed', color: 'red', position: 3 },
];

const rel = (targetObject: string) => ({ kind: 'MANY_TO_ONE' as const, targetObject });

registerStandardObject({
  apiName: 'call', labelSingular: 'Call', labelPlural: 'Calls', icon: 'phone', tableName: 'call_record', labelIdentifierField: 'fromNumber',
  description: 'A telephone call handled through the connected telephony platform.',
  fields: [
    { apiName: 'direction', label: 'Direction', type: 'SELECT', isNullable: false, defaultValue: 'OUTBOUND', options: CALL_DIRECTIONS },
    { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'RINGING', options: CALL_STATUSES },
    { apiName: 'fromNumber', label: 'From', type: 'TEXT' },
    { apiName: 'toNumber', label: 'To', type: 'TEXT' },
    { apiName: 'startedAt', label: 'Started', type: 'DATE_TIME' },
    { apiName: 'answeredAt', label: 'Answered', type: 'DATE_TIME' },
    { apiName: 'endedAt', label: 'Ended', type: 'DATE_TIME' },
    { apiName: 'durationSeconds', label: 'Duration (s)', type: 'NUMBER', settings: { kind: 'int' } },
    { apiName: 'talkSeconds', label: 'Talk time (s)', type: 'NUMBER', settings: { kind: 'int' } },
    { apiName: 'waitSeconds', label: 'Wait time (s)', type: 'NUMBER', settings: { kind: 'int' } },
    { apiName: 'recordingRef', label: 'Recording', type: 'TEXT' },
    { apiName: 'dispositionCode', label: 'Disposition code', type: 'TEXT' },
    { apiName: 'dispositionLabel', label: 'Disposition', type: 'TEXT' },
    { apiName: 'notes', label: 'Notes', type: 'TEXT' },
    { apiName: 'campaign', label: 'Campaign', type: 'TEXT' },
    // Filled only by the call-event ingest path; `readOnly` makes the records API refuse client writes, `isSystem` shows them locked on the record page.
    { apiName: 'queue', label: 'Queue', type: 'TEXT', isSystem: true, settings: { readOnly: true }, description: 'The queue that handled the call.' },
    { apiName: 'carrier', label: 'Network', type: 'TEXT', isSystem: true, settings: { readOnly: true }, description: 'The caller or callee network, reported or derived from the number prefix.' },
    { apiName: 'wrapSeconds', label: 'Wrap time (s)', type: 'NUMBER', isSystem: true, settings: { kind: 'int', readOnly: true }, description: 'After-call work, from hang-up to disposition.' },
    { apiName: 'agentId', label: 'Agent', type: 'RELATION', relation: rel('tenantMember') },
    { apiName: 'externalCallId', label: 'Platform call id', type: 'TEXT' },
    { apiName: 'provider', label: 'Platform', type: 'TEXT' },
    { apiName: 'personId', label: 'Contact', type: 'RELATION', relation: rel('person') },
    { apiName: 'companyId', label: 'Account', type: 'RELATION', relation: rel('company') },
    { apiName: 'opportunityId', label: 'Deal', type: 'RELATION', relation: rel('opportunity') },
    { apiName: 'leadId', label: 'Lead', type: 'UUID', description: 'Soft link: the lead object ships in another module.' },
    { apiName: 'ticketId', label: 'Ticket', type: 'UUID', description: 'Soft link: the ticket object ships in another module.' },
    { apiName: 'legalHold', label: 'Legal hold', type: 'BOOLEAN', isNullable: false, defaultValue: false },
    { apiName: 'retentionUntil', label: 'Retain until', type: 'DATE_TIME' },
    { apiName: 'callbackAt', label: 'Callback at', type: 'DATE_TIME' },
  ],
});
