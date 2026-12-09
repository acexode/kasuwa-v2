// W24-A phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../fixture-data';

/**
 * Mirrors PUT /usage/rates (UsageController.rates): rate table in credits per unit, the credit price in minor units and the rollover cap.
 * There is no GET for it yet: phase 2 needs a small additive `GET /usage/rates`.
 */
export type UsageRates = { rateTable: Record<string, number>; currency: string; creditPriceMinor: number; rolloverCap: number | null };

export const USAGE_METERS = ['ai_tokens', 'ai_call', 'agent_run', 'api_request', 'email_sent'] as const;

export const usageRatesFixture = (v: FixtureVariant): UsageRates => (v === 'empty'
  ? { rateTable: {}, currency: 'NGN', creditPriceMinor: 100, rolloverCap: null }
  : { rateTable: { ai_tokens: 0.002, ai_call: 5, agent_run: 12, api_request: 0.01, email_sent: 0.25 }, currency: 'NGN', creditPriceMinor: 100, rolloverCap: 50000 });

/** POST /usage/grants body (kind, amount, expiresAt, note). `reason` is sent as `note`. */
export type GrantInput = { kind: 'trial' | 'topup' | 'compensation' | 'plan'; amount: number; expiresAt?: string; reason: string };
/** POST /usage/limits/:id/override body (maxValue, expiresAt, subjectId). The API has no reason field yet. */
export type OverrideInput = { limitId: string; maxValue: number; expiresAt: string; reason: string };
export type RatesInput = UsageRates & { reason: string };
