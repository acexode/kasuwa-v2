import { registerStandardObject } from '../../core/metadata/standard-objects';

/**
 * W4-10 standard objects. Registered once at import; every consumer imports this file for the side effect
 * (`documents.module.ts`, the e2e fixtures). Guarded so a second import (vitest module reset) is harmless.
 */
let done = false;
export function registerW410Objects(): void {
  if (done) return;
  done = true;

  registerStandardObject({
    apiName: 'documentTemplate', labelSingular: 'Document template', labelPlural: 'Document templates', icon: 'file-text',
    tableName: 'document_template', labelIdentifierField: 'name', programmeScoped: false,
    description: 'Rich text with merge fields and repeating line tables, rendered to PDF or DOCX from any record.',
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'description', label: 'Description', type: 'TEXT' },
      { apiName: 'targetObject', label: 'Object', type: 'TEXT', description: 'Api name of the object this template merges from.' },
      { apiName: 'body', label: 'Body', type: 'RAW_JSON', isNullable: false, defaultValue: { blocks: [] } },
      { apiName: 'isActive', label: 'Active', type: 'BOOLEAN', isNullable: false, defaultValue: true },
    ],
  });

  registerStandardObject({
    apiName: 'esignEnvelope', labelSingular: 'Envelope', labelPlural: 'Envelopes', icon: 'pen-tool',
    tableName: 'esign_envelope', labelIdentifierField: 'name',
    description: 'A document sent for e-signature: signers, order, fields and audit trail.',
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      {
        apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'DRAFT', isSystem: true,
        options: [
          { value: 'DRAFT', label: 'Draft', color: 'gray', position: 0 },
          { value: 'SENT', label: 'Sent', color: 'blue', position: 1 },
          { value: 'IN_PROGRESS', label: 'In progress', color: 'orange', position: 2 },
          { value: 'COMPLETED', label: 'Completed', color: 'green', position: 3 },
          { value: 'DECLINED', label: 'Declined', color: 'red', position: 4 },
          { value: 'VOIDED', label: 'Voided', color: 'gray', position: 5 },
          { value: 'EXPIRED', label: 'Expired', color: 'gray', position: 6 },
        ],
      },
      { apiName: 'subject', label: 'Email subject', type: 'TEXT' },
      { apiName: 'message', label: 'Message', type: 'TEXT' },
      { apiName: 'targetObject', label: 'Linked object', type: 'TEXT' },
      { apiName: 'targetId', label: 'Linked record', type: 'UUID' },
      { apiName: 'sourceFileId', label: 'Source file', type: 'UUID', isSystem: true },
      { apiName: 'signedFileId', label: 'Signed file', type: 'UUID', isSystem: true },
      { apiName: 'certificateFileId', label: 'Certificate file', type: 'UUID', isSystem: true },
      { apiName: 'documentHash', label: 'Document hash', type: 'TEXT', isSystem: true },
      { apiName: 'signedHash', label: 'Signed hash', type: 'TEXT', isSystem: true },
      { apiName: 'signingOrder', label: 'Sequential signing', type: 'BOOLEAN', isNullable: false, defaultValue: true },
      { apiName: 'requireOtp', label: 'Require OTP', type: 'BOOLEAN', isNullable: false, defaultValue: false },
      { apiName: 'isProposal', label: 'Proposal', type: 'BOOLEAN', isNullable: false, defaultValue: false },
      { apiName: 'sentAt', label: 'Sent at', type: 'DATE_TIME', isSystem: true },
      { apiName: 'completedAt', label: 'Completed at', type: 'DATE_TIME', isSystem: true },
      { apiName: 'expiresAt', label: 'Expires at', type: 'DATE_TIME' },
    ],
  });

  registerStandardObject({
    apiName: 'customButton', labelSingular: 'Custom button', labelPlural: 'Custom buttons', icon: 'mouse-pointer-click',
    tableName: 'custom_button', labelIdentifierField: 'name', programmeScoped: false,
    description: 'Admin-defined buttons on record pages and lists: open a URL, run a workflow or run a logic function.',
    fields: [
      { apiName: 'name', label: 'Label', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'targetObject', label: 'Object', type: 'TEXT', isNullable: false, defaultValue: '' },
      {
        apiName: 'placement', label: 'Placement', type: 'SELECT', isNullable: false, defaultValue: 'RECORD',
        options: [
          { value: 'RECORD', label: 'Record page', color: 'blue', position: 0 },
          { value: 'LIST', label: 'List', color: 'purple', position: 1 },
          { value: 'BOTH', label: 'Both', color: 'green', position: 2 },
        ],
      },
      {
        apiName: 'actionType', label: 'Action', type: 'SELECT', isNullable: false, defaultValue: 'URL',
        options: [
          { value: 'URL', label: 'Open URL', color: 'blue', position: 0 },
          { value: 'WORKFLOW', label: 'Run workflow', color: 'orange', position: 1 },
          { value: 'FUNCTION', label: 'Run logic function', color: 'purple', position: 2 },
        ],
      },
      { apiName: 'urlTemplate', label: 'URL template', type: 'TEXT' },
      { apiName: 'workflowId', label: 'Workflow', type: 'UUID' },
      { apiName: 'functionName', label: 'Logic function', type: 'TEXT' },
      { apiName: 'visibilityExpression', label: 'Visible when', type: 'TEXT' },
      { apiName: 'icon', label: 'Icon', type: 'TEXT' },
      { apiName: 'confirmMessage', label: 'Confirmation message', type: 'TEXT' },
      { apiName: 'openInNewTab', label: 'Open in new tab', type: 'BOOLEAN', isNullable: false, defaultValue: true },
      { apiName: 'isActive', label: 'Active', type: 'BOOLEAN', isNullable: false, defaultValue: true },
    ],
  });

  registerStandardObject({
    apiName: 'checkIn', labelSingular: 'Check-in', labelPlural: 'Check-ins', icon: 'map-pin',
    tableName: 'check_in', labelIdentifierField: 'name',
    description: 'Field-sales visit to an account or contact, with coordinates and an optional photo.',
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'targetObject', label: 'Object', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'targetId', label: 'Record', type: 'UUID' },
      { apiName: 'memberId', label: 'Member', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' } },
      {
        apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'OPEN',
        options: [{ value: 'OPEN', label: 'Open', color: 'orange', position: 0 }, { value: 'CLOSED', label: 'Closed', color: 'green', position: 1 }],
      },
      { apiName: 'checkedInAt', label: 'Checked in at', type: 'DATE_TIME', isNullable: false },
      { apiName: 'checkedOutAt', label: 'Checked out at', type: 'DATE_TIME' },
      { apiName: 'location', label: 'Check-in location', type: 'GEOLOCATION' },
      { apiName: 'checkOutLocation', label: 'Check-out location', type: 'GEOLOCATION' },
      { apiName: 'distanceFromRecordM', label: 'Distance from record (m)', type: 'NUMBER', settings: { kind: 'int' } },
      { apiName: 'photoFileId', label: 'Photo', type: 'UUID' },
      { apiName: 'note', label: 'Note', type: 'TEXT' },
    ],
  });
}

registerW410Objects();
