// Web-facing contracts. Types that exist in @kasuwa/shared are re-exported from there; the rest are web-only response shapes.
import type { FieldType, Filter, FilterOp, ProblemDetails as SharedProblem } from '@kasuwa/shared';

export type { FieldType, Filter, FilterOp };
/** Problem details as the client builds them: `type` is optional because network and parse failures have none. */
export type ProblemDetails = Omit<SharedProblem, 'type'> & { type?: string };

export type ListResponse<T> = {
  data: T[];
  pageInfo: { endCursor: string | null; hasNextPage: boolean };
  totalCount?: number;
};
export type ItemResponse<T> = { data: T };

export type Money = { amountMinor: string; currencyCode: string };

export type SelectOption = { value: string; label: string; color?: string; position?: number; /** Pipeline stages carry the win probability (percent). */ probability?: number };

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

// Auth: mirrors GET /auth/me (`{ data }`) as served by the API.
export type AuthUser = {
  id: string; email: string; name?: string | null; locale?: string | null; /** False until the person picks a language; the workspace default applies until then. */ localeChosen?: boolean; timeZone?: string | null; emailVerifiedAt?: string | null;
  avatarUrl?: string | null; preferences?: UserPreferenceValues;
};
/** Server-persisted experience preferences (`user.preferences`). Every key is optional; absent or 'auto' follows the locale or device. */
export type UserPreferenceValues = {
  theme?: 'light' | 'dark' | 'system'; density?: 'compact' | 'default' | 'comfortable'; densityVersion?: 2;
  dateFormat?: 'auto' | 'dmy' | 'mdy' | 'ymd'; timeFormat?: 'auto' | '12h' | '24h';
  numberFormat?: 'auto' | 'comma-dot' | 'dot-comma' | 'space-comma' | 'apostrophe-dot';
  firstDayOfWeek?: 'auto' | '0' | '1' | '6'; currency?: string; openRecordsIn?: 'panel' | 'page' | 'split'; labs?: Record<string, boolean>;
  /** App preferences (settings > You > App preferences). */
  newTabOnModClick?: boolean; startPage?: 'home' | 'deals' | 'inbox' | 'contacts' | 'tasks'; rowsPerPage?: 25 | 50 | 100;
  dealsView?: 'board' | 'list'; inboxView?: 'assigned' | 'all' | 'unassigned'; clickToCall?: 'softphone' | 'whatsapp' | 'device';
  openCallerRecord?: boolean; confirmTemplate?: boolean; confirmBulk?: boolean; confirmLeave?: boolean;
  reduceMotion?: boolean; largerText?: boolean; underlineLinks?: boolean; keyboardShortcuts?: boolean;
  /** What teammates see on the profile card. */
  profile?: { jobTitle?: string; pronunciation?: string; languages?: string[]; workingHours?: { days?: 'weekdays' | 'everyday' | 'weekends'; from?: string; to?: string } };
  notifications?: { quiet?: { on?: boolean; from?: string; to?: string; weekends?: boolean; urgent?: boolean }; summary?: { on?: boolean; hour?: number } };
};
export type TenantSummary = {
  id: string; slug: string; name: string; region?: string; defaultLocale?: string; defaultCurrency?: string; defaultTimeZone?: string; status?: string; /** Set while a deleted workspace can still be restored. */ purgeAfter?: string | null;
};
/** Raw membership as the API nests it. */
export type ApiMembership = { memberId: string; status: string; tenant: TenantSummary };
/** Flattened for the UI: `slug`/`name` are lifted from `tenant`. */
export type TenantMembership = { tenantId: string; memberId: string; slug: string; name: string; status?: string; /** The workspace's own status; anything but 'active' (deleted, suspended) cannot be opened. */ tenantStatus?: string; purgeAfter?: string | null; role?: string | null; defaultLocale?: string; defaultCurrency?: string; defaultTimeZone?: string };
export type MeResponse = { user: AuthUser; memberships: TenantMembership[] };
export type ApiMeResponse = { user: AuthUser; memberships: ApiMembership[] };
export type TokenResponse = { accessToken: string };
/** 202 body of POST /auth/login when a second factor is required. */
export type LoginChallenge = { challenge: { type: string; token: string; methods?: { code: boolean; sms: boolean } } };

export const flattenMe = (r: ApiMeResponse): MeResponse => ({
  user: r.user,
  memberships: r.memberships.map((m) => ({ tenantId: m.tenant.id, memberId: m.memberId, slug: m.tenant.slug, name: m.tenant.name, status: m.status, tenantStatus: m.tenant.status, purgeAfter: m.tenant.purgeAfter ?? null, defaultLocale: m.tenant.defaultLocale, defaultCurrency: m.tenant.defaultCurrency, defaultTimeZone: m.tenant.defaultTimeZone })),
});

/** A workspace a member can open: its status is unknown (older responses) or active. */
export const isLiveMembership = (m: TenantMembership): boolean => !m.tenantStatus || m.tenantStatus === 'active';
