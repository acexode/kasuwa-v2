import type { SelectOption } from '@kasuwa/shared';
import { registerStandardObject } from '../../core/metadata/standard-objects';

const opts = (...values: string[]): SelectOption[] => values.map((value, position) => ({ value, label: value.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()), color: 'gray', position }));

export const CONSENT_STATUSES = ['GRANTED', 'WITHDRAWN', 'DENIED', 'PENDING'] as const;
export const LAWFUL_BASES = ['CONSENT', 'CONTRACT', 'LEGAL_OBLIGATION', 'VITAL_INTERESTS', 'PUBLIC_TASK', 'LEGITIMATE_INTEREST'] as const;
export const DSAR_TYPES = ['ACCESS', 'ERASURE'] as const;
export const DSAR_STATUSES = ['RECEIVED', 'VERIFYING', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'] as const;
export const REGIMES = ['NDPA', 'POPIA', 'KENYA_DPA'] as const;

let done = false;

/** Registers W4-9's standard objects (idempotent; called when the module loads). */
export function registerComplianceObjects(): void {
  if (done) return;
  done = true;
  const common = { icon: 'shield-check', programmeScoped: false } as const;
  registerStandardObject({
    ...common, apiName: 'consentRecord', labelSingular: 'Consent record', labelPlural: 'Consent records', tableName: 'consent_record', labelIdentifierField: 'purpose',
    description: 'Consent ledger: one row per grant or withdrawal, with evidence.',
    fields: [
      { apiName: 'personId', label: 'Person', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'person' } },
      { apiName: 'subjectType', label: 'Subject type', type: 'SELECT', isNullable: false, defaultValue: 'person', options: opts('person', 'lead', 'contact_point') },
      { apiName: 'subjectId', label: 'Subject (lead)', type: 'UUID' },
      { apiName: 'contactPoint', label: 'Contact point', type: 'TEXT' },
      { apiName: 'carriedFrom', label: 'Carried from', type: 'UUID' },
      { apiName: 'purpose', label: 'Purpose', type: 'TEXT', isNullable: false, defaultValue: 'marketing' },
      { apiName: 'channel', label: 'Channel', type: 'SELECT', isNullable: false, defaultValue: 'ALL', options: opts('ALL', 'EMAIL', 'SMS', 'WHATSAPP', 'VOICE', 'PUSH') },
      { apiName: 'lawfulBasis', label: 'Lawful basis', type: 'SELECT', isNullable: false, defaultValue: 'CONSENT', options: opts(...LAWFUL_BASES) },
      { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'GRANTED', options: opts(...CONSENT_STATUSES) },
      { apiName: 'source', label: 'Source', type: 'TEXT' },
      { apiName: 'ipAddress', label: 'IP address', type: 'TEXT' },
      { apiName: 'textVersion', label: 'Consent text version', type: 'TEXT' },
      { apiName: 'evidence', label: 'Evidence', type: 'RAW_JSON' },
      { apiName: 'grantedAt', label: 'Granted at', type: 'DATE_TIME' },
      { apiName: 'expiresAt', label: 'Expires at', type: 'DATE_TIME' },
      { apiName: 'withdrawnAt', label: 'Withdrawn at', type: 'DATE_TIME' },
    ],
  });
  registerStandardObject({
    ...common, apiName: 'dndEntry', labelSingular: 'DND entry', labelPlural: 'DND list', tableName: 'dnd_entry', labelIdentifierField: 'e164', icon: 'phone-off',
    description: 'Do-not-disturb numbers (tenant list and NCC registry), E.164.',
    fields: [
      { apiName: 'e164', label: 'Number (E.164)', type: 'TEXT', isNullable: false },
      { apiName: 'source', label: 'Source', type: 'SELECT', isNullable: false, defaultValue: 'TENANT', options: opts('TENANT', 'NCC', 'CUSTOMER_REQUEST') },
      { apiName: 'reason', label: 'Reason', type: 'TEXT' },
      { apiName: 'expiresAt', label: 'Expires at', type: 'DATE_TIME' },
    ],
  });
  registerStandardObject({
    ...common, apiName: 'dsarRequest', labelSingular: 'DSAR', labelPlural: 'DSARs', tableName: 'dsar_request', labelIdentifierField: 'requesterName', icon: 'file-search',
    description: 'Data-subject access and erasure requests with a statutory clock.',
    fields: [
      { apiName: 'personId', label: 'Person', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'person' } },
      { apiName: 'type', label: 'Type', type: 'SELECT', isNullable: false, defaultValue: 'ACCESS', options: opts(...DSAR_TYPES) },
      { apiName: 'regime', label: 'Regime', type: 'SELECT', isNullable: false, defaultValue: 'NDPA', options: opts(...REGIMES) },
      { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'RECEIVED', options: opts(...DSAR_STATUSES) },
      { apiName: 'identityStatus', label: 'Identity verification', type: 'SELECT', isNullable: false, defaultValue: 'PENDING', options: opts('PENDING', 'VERIFIED', 'FAILED') },
      { apiName: 'requesterName', label: 'Requester', type: 'TEXT' },
      { apiName: 'requesterEmail', label: 'Requester email', type: 'TEXT' },
      { apiName: 'receivedAt', label: 'Received at', type: 'DATE_TIME' },
      { apiName: 'dueAt', label: 'Due at', type: 'DATE_TIME' },
      { apiName: 'completedAt', label: 'Completed at', type: 'DATE_TIME' },
      { apiName: 'notes', label: 'Notes', type: 'TEXT' },
      { apiName: 'result', label: 'Result', type: 'RAW_JSON' },
      { apiName: 'certificateId', label: 'Certificate', type: 'UUID' },
    ],
  });
  registerStandardObject({
    ...common, apiName: 'retentionPolicy', labelSingular: 'Retention policy', labelPlural: 'Retention policies', tableName: 'retention_policy', labelIdentifierField: 'name', icon: 'timer',
    description: 'Age plus criteria rules that delete or anonymise records nightly.',
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'objectApiName', label: 'Object', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'scopeProgrammeId', label: 'Programme', type: 'UUID' },
      { apiName: 'ageField', label: 'Age field', type: 'TEXT', isNullable: false, defaultValue: 'createdAt' },
      { apiName: 'ageDays', label: 'Age (days)', type: 'NUMBER', isNullable: false, defaultValue: 365, settings: { kind: 'int' } },
      { apiName: 'criteria', label: 'Criteria', type: 'RAW_JSON' },
      { apiName: 'action', label: 'Action', type: 'SELECT', isNullable: false, defaultValue: 'DELETE', options: opts('DELETE', 'ANONYMISE') },
      { apiName: 'anonymiseFields', label: 'Fields to anonymise', type: 'RAW_JSON' },
      { apiName: 'isActive', label: 'Active', type: 'BOOLEAN', isNullable: false, defaultValue: true },
      { apiName: 'lastRunAt', label: 'Last run', type: 'DATE_TIME' },
      { apiName: 'lastRunSummary', label: 'Last run summary', type: 'RAW_JSON' },
    ],
  });
  registerStandardObject({
    ...common, apiName: 'legalHold', labelSingular: 'Legal hold', labelPlural: 'Legal holds', tableName: 'legal_hold', labelIdentifierField: 'name', icon: 'gavel',
    description: 'Blocks deletion, retention and erasure for a record, person or programme.',
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'scopeType', label: 'Scope', type: 'SELECT', isNullable: false, defaultValue: 'RECORD', options: opts('RECORD', 'PERSON', 'PROGRAMME') },
      { apiName: 'targetObject', label: 'Target object', type: 'TEXT' },
      { apiName: 'targetId', label: 'Target record', type: 'UUID' },
      { apiName: 'scopeProgrammeId', label: 'Programme', type: 'UUID' },
      { apiName: 'reason', label: 'Reason', type: 'TEXT' },
      { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'ACTIVE', options: opts('ACTIVE', 'RELEASED') },
      { apiName: 'placedAt', label: 'Placed at', type: 'DATE_TIME' },
      { apiName: 'releasedAt', label: 'Released at', type: 'DATE_TIME' },
      { apiName: 'releaseReason', label: 'Release reason', type: 'TEXT' },
    ],
  });
}

registerComplianceObjects();
