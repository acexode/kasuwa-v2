// W24-C phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../w24c/fixture-data';

/** GET /leads/capture-config (SALES_ADMIN). The secret itself is never returned again, only its last four characters. */
export type LeadCaptureConfig = { configured: false } | { configured: true; secretHint: string; source: string };

export const leadCaptureFixture = (v: FixtureVariant): LeadCaptureConfig => v === 'empty' ? { configured: false } : { configured: true, secretHint: '…9c41', source: 'Missed call' };
