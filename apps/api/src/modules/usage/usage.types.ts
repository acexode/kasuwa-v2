export const UsageKind = {
  AI_TOKENS: 'ai_tokens',
  WORKFLOW_RUN: 'workflow_run',
  CODE_EXECUTION: 'code_execution',
  EMAIL_SENT: 'email_sent',
  API_REQUEST: 'api_request',
  STORAGE_MB: 'storage_mb',
} as const;

/** Default credits per unit. Tenants override entries in `usage_config.rate_table`. */
export const DEFAULT_RATE_TABLE: Record<string, number> = {
  ai_tokens: 0.002,
  ai_cache_tokens: 0.0002,
  workflow_run: 1,
  code_execution: 2,
  email_sent: 0.2,
  api_request: 0.001,
  storage_mb: 0.01,
};

export type SubjectType = 'tenant' | 'member' | 'api_key' | 'agent' | 'workflow' | 'logic_function';
export type UsageSubject = { type: SubjectType; id?: string | null };

export type LimitKind = 'rate' | 'quota' | 'stock';
export type WindowUnit = 'second' | 'minute' | 'hour' | 'day' | 'week' | 'month' | 'billing_period';

export type UsageLimit = {
  id: string;
  tenantId: string;
  kind: LimitKind;
  metric: string;
  subjectType: SubjectType;
  subjectId: string | null;
  windowUnit: WindowUnit | null;
  windowSize: number;
  maxValue: number;
  enabled: boolean;
};

export type CheckRequest = {
  tenantId: string;
  metric: string;
  /** Who the usage belongs to besides the tenant. Limits on the tenant always apply. */
  subjects?: UsageSubject[];
  memberId?: string | null;
  quantity?: number;
};

export type CheckResult = {
  allowed: boolean;
  reason?: 'rate_limited' | 'quota_exceeded' | 'stock_exceeded' | 'no_credits' | 'member_allowance_exceeded';
  limitId?: string;
  limit?: number;
  used?: number;
  retryAfterMs?: number;
};

export type RecordRequest = {
  tenantId: string;
  kind: string;
  quantity: number;
  memberId?: string | null;
  subjects?: UsageSubject[];
  /** Overrides rate-table pricing (the AI gateway prices tokens per model). */
  credits?: number;
  meta?: Record<string, unknown>;
};

export type CreditGrantKind = 'trial' | 'topup' | 'compensation' | 'plan' | 'rollover';
