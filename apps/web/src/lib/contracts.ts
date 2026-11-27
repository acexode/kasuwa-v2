// TEMP: replace with @kasuwa/shared after wave-1 merge
// Hand-mirrored from docs/ARCHITECTURE.md §6-7. Keep names identical to the shared package so the swap is an import change.

export type ListResponse<T> = {
  data: T[];
  pageInfo: { endCursor: string | null; hasNextPage: boolean };
  totalCount?: number;
};
export type ItemResponse<T> = { data: T };

export type ProblemDetails = {
  type?: string;
  title: string;
  status: number;
  detail?: string;
  errors?: { field: string; message: string }[];
};

export type FieldType =
  | 'TEXT' | 'NUMBER' | 'NUMERIC' | 'BOOLEAN' | 'DATE' | 'DATE_TIME' | 'SELECT' | 'MULTI_SELECT' | 'RATING' | 'CURRENCY'
  | 'ADDRESS' | 'EMAILS' | 'PHONES' | 'LINKS' | 'FULL_NAME' | 'ACTOR' | 'RICH_TEXT' | 'FILES' | 'ARRAY' | 'RAW_JSON'
  | 'UUID' | 'RELATION' | 'MORPH_RELATION' | 'POSITION' | 'FORMULA';

export type Money = { amountMinor: string; currencyCode: string };

export type SelectOption = { value: string; label: string; color?: string; position?: number };

export type FieldMetadata = {
  id: string;
  objectId: string;
  apiName: string;
  label: string;
  type: FieldType;
  isSystem: boolean;
  isCustom: boolean;
  isNullable: boolean;
  isActive: boolean;
  options?: SelectOption[] | null;
  settings?: Record<string, unknown> | null;
  relation?: Record<string, unknown> | null;
  position: number;
};

export type ObjectMetadata = {
  id: string;
  apiName: string;
  labelSingular: string;
  labelPlural: string;
  icon?: string | null;
  isSystem: boolean;
  isCustom: boolean;
  isActive: boolean;
  labelIdentifierField?: string | null;
  fields?: FieldMetadata[];
};

export type RecordRow = { id: string; updatedAt?: string; createdAt?: string; [field: string]: unknown };

export type FilterOp =
  | 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'nin' | 'contains' | 'notContains' | 'startsWith'
  | 'isEmpty' | 'isNotEmpty' | 'between' | 'relative';
export type Filter =
  | { and?: Filter[]; or?: Filter[]; not?: Filter }
  | { [fieldPath: string]: { [op in FilterOp]?: unknown } };

// Auth. The exact /auth/me shape is not pinned in ARCHITECTURE.md; this is the assumed contract (see S0-web report).
export type AuthUser = { id: string; email: string; name?: string | null; locale?: string | null; timeZone?: string | null };
export type TenantMembership = { tenantId: string; slug: string; name: string; role?: string | null };
export type MeResponse = { user: AuthUser; memberships: TenantMembership[] };
export type TokenResponse = { accessToken: string };
