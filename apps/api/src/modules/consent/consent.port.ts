import type { Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';

/** Injection token. Provided by W4-9's ComplianceModule (global); consumers inject it with `@Optional()` and deny when absent. */
export const CONSENT_PORT = Symbol('CONSENT_PORT');

export const CONSENT_CHANNELS = ['EMAIL', 'SMS', 'WHATSAPP', 'VOICE', 'PUSH'] as const;
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];
/** Channels that address a phone number (DND registry and quiet hours apply). */
export const PHONE_CHANNELS: readonly ConsentChannel[] = ['SMS', 'WHATSAPP', 'VOICE'];

/**
 * Purpose of the contact. `marketing` always needs consent in opt-in mode (POPIA s.69); `service` (relationship
 * messages) and `transactional` (receipts, OTPs, legally required notices) do not, but an explicit withdrawal for
 * the same purpose still blocks them and DND / suppression still applies to everything except `transactional`.
 */
export const CONSENT_PURPOSES = ['marketing', 'service', 'transactional'] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export type ConsentReason =
  | 'allowed'
  | 'person_not_found'
  | 'no_address'
  | 'no_consent'
  | 'consent_withdrawn'
  | 'consent_expired'
  | 'channel_disabled'
  | 'dnd'
  | 'suppressed'
  | 'quiet_hours';

export type ConsentDecision = {
  allowed: boolean;
  reason: ConsentReason;
  /** Human-readable explanation, safe to show to agents. */
  message: string;
  /** Set when `reason` is `quiet_hours`: the first instant contact is allowed again (ISO 8601). */
  retryAt?: string;
  /** Address the checks were run against (normalised E.164 or lower-case email). */
  address?: string;
};

export type CanContactOptions = {
  /** Tenant to check. Defaults to the ambient request context. */
  ctx?: RequestContext;
  tenantId?: string;
  /** Reuse an open tenant transaction (must belong to the same tenant). */
  tx?: Tx;
  /** Check a specific address instead of every address on the person. */
  address?: string;
  /** Evaluate at a given time (tests, scheduling). */
  at?: Date;
};

export type QuietHoursResult = { inQuietHours: boolean; nextAllowedAt: string | null; window: { start: string; end: string; timeZone: string } };

/**
 * What W4-4 (campaigns), W4-5 (channels) and W4-6 (telephony) call before they contact a person.
 * Every implementation must fail closed: when in doubt the decision is `allowed: false`.
 */
export type ConsentPort = {
  canContact(personId: string, channel: ConsentChannel, purpose: ConsentPurpose, opts?: CanContactOptions): Promise<ConsentDecision>;
  /** True when the number (any format) is on the tenant DND list or the NCC registry. */
  isDnd(phone: string, opts?: Pick<CanContactOptions, 'ctx' | 'tenantId' | 'tx'>): Promise<boolean>;
  /** Quiet-hours state for a number (country inferred from the calling code) or a bare ISO country code. */
  quietHours(numberOrCountry: string, opts?: Pick<CanContactOptions, 'ctx' | 'tenantId' | 'tx' | 'at'>): Promise<QuietHoursResult>;
};

/** Fallback for consumers when `CONSENT_PORT` is not bound: never contacts anyone. */
export const DENY_ALL_CONSENT: ConsentPort = {
  canContact: async () => ({ allowed: false, reason: 'no_consent', message: 'Consent service is not configured' }),
  isDnd: async () => true,
  quietHours: async () => ({ inQuietHours: true, nextAllowedAt: null, window: { start: '08:00', end: '20:00', timeZone: 'UTC' } }),
};
