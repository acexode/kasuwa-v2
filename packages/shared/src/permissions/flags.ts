/**
 * System permission flags. Roles hold a set of these in `role_permission_flag`.
 * Streams add flags here (additive); Admin automatically receives every flag in `ALL_PERMISSION_FLAGS`.
 */
export const PermissionFlag = {
  // Settings areas
  ROLES: 'ROLES',
  DATA_MODEL: 'DATA_MODEL',
  SECURITY: 'SECURITY',
  WORKSPACE: 'WORKSPACE',
  WORKSPACE_MEMBERS: 'WORKSPACE_MEMBERS',
  BILLING: 'BILLING',
  LAYOUTS: 'LAYOUTS',
  VIEWS: 'VIEWS',
  APPLICATIONS: 'APPLICATIONS',
  API_KEYS_AND_WEBHOOKS: 'API_KEYS_AND_WEBHOOKS',
  CONNECTED_ACCOUNTS: 'CONNECTED_ACCOUNTS',
  AUDIT_LOGS: 'AUDIT_LOGS',
  // Data movement
  IMPORT_CSV: 'IMPORT_CSV',
  EXPORT_CSV: 'EXPORT_CSV',
  UPLOAD_FILE: 'UPLOAD_FILE',
  DOWNLOAD_FILE: 'DOWNLOAD_FILE',
  // Automation and AI
  WORKFLOWS: 'WORKFLOWS',
  AI: 'AI',
  AI_SETTINGS: 'AI_SETTINGS',
  SEND_EMAIL_TOOL: 'SEND_EMAIL_TOOL',
  HTTP_REQUEST_TOOL: 'HTTP_REQUEST_TOOL',
  // Support and security operations
  IMPERSONATE: 'IMPERSONATE',
  IMPERSONATE_ACROSS_PROGRAMMES: 'IMPERSONATE_ACROSS_PROGRAMMES',
  SSO_BYPASS: 'SSO_BYPASS',
  // Kasuwa contact-centre and commerce flags
  RECORDING_PLAYBACK: 'RECORDING_PLAYBACK',
  RECORDING_DOWNLOAD: 'RECORDING_DOWNLOAD',
  BARGE_WHISPER: 'BARGE_WHISPER',
  SCRIPT_PUBLISH: 'SCRIPT_PUBLISH',
  DISPOSITION_EDIT: 'DISPOSITION_EDIT',
  QA_DISPUTE_REVIEW: 'QA_DISPUTE_REVIEW',
  PAYMENT_LINK_CREATE: 'PAYMENT_LINK_CREATE',
  EINVOICE_ISSUE: 'EINVOICE_ISSUE',
  // W4-7: revenue intelligence
  REVENUE_ADMIN: 'REVENUE_ADMIN',
  FORECAST_ADJUST: 'FORECAST_ADJUST',
  // W4-6 contact centre
  TELEPHONY_ADMIN: 'TELEPHONY_ADMIN',
  QA_MANAGE: 'QA_MANAGE',
  // W4-1: sales core
  SALES_ADMIN: 'SALES_ADMIN',
  // W4-10: e-signature and configuration sandboxes
  ESIGN_SEND: 'ESIGN_SEND',
  SANDBOX_MANAGE: 'SANDBOX_MANAGE',
  // W4-9 compliance
  COMPLIANCE_ADMIN: 'COMPLIANCE_ADMIN',
  DSAR_MANAGE: 'DSAR_MANAGE',
  LEGAL_HOLD_MANAGE: 'LEGAL_HOLD_MANAGE',
  // W4-8: portals, partners, community, chat integrations
  PORTALS_MANAGE: 'PORTALS_MANAGE',
  PARTNERS_MANAGE: 'PARTNERS_MANAGE',
  COMMUNITY_MODERATE: 'COMMUNITY_MODERATE',
  CHATOPS_MANAGE: 'CHATOPS_MANAGE',
  // W4-3 customer service
  SERVICE_ADMIN: 'SERVICE_ADMIN',
  KB_PUBLISH: 'KB_PUBLISH',
  MARKETING_MANAGE: 'MARKETING_MANAGE',
  MARKETING_SEND: 'MARKETING_SEND',
  // W4-5 omnichannel inbox
  CHANNELS_MANAGE: 'CHANNELS_MANAGE',
  ROUTING_MANAGE: 'ROUTING_MANAGE',
  CHATBOTS_MANAGE: 'CHATBOTS_MANAGE',
  // W4-2: commerce settings, payment gateway credentials, tax rules and billing jobs.
  COMMERCE_ADMIN: 'COMMERCE_ADMIN',
} as const;

export type PermissionFlagName = (typeof PermissionFlag)[keyof typeof PermissionFlag];
export const ALL_PERMISSION_FLAGS: PermissionFlagName[] = Object.values(PermissionFlag);

/** Flags the default Member role receives. */
export const MEMBER_DEFAULT_FLAGS: PermissionFlagName[] = [
  PermissionFlag.IMPORT_CSV,
  PermissionFlag.EXPORT_CSV,
  PermissionFlag.UPLOAD_FILE,
  PermissionFlag.DOWNLOAD_FILE,
];

export const OBJECT_ACTIONS = ['read', 'create', 'update', 'softDelete', 'destroy'] as const;
export type ObjectAction = (typeof OBJECT_ACTIONS)[number];
