import type { Money } from './spi';

/**
 * Indicative per-message rates, in millionths of USD. They exist for the pre-send estimator and for least-cost routing; real
 * billing comes from the providers. Tenants override any entry with `config.rates` on the channel account.
 */
export const WHATSAPP_RATES: Record<string, Record<'MARKETING' | 'UTILITY' | 'AUTHENTICATION' | 'SERVICE', number>> = {
  NG: { MARKETING: 51_600, UTILITY: 6_700, AUTHENTICATION: 6_700, SERVICE: 0 },
  GH: { MARKETING: 40_900, UTILITY: 12_300, AUTHENTICATION: 12_300, SERVICE: 0 },
  KE: { MARKETING: 40_900, UTILITY: 4_800, AUTHENTICATION: 4_800, SERVICE: 0 },
  ZA: { MARKETING: 37_900, UTILITY: 7_600, AUTHENTICATION: 7_600, SERVICE: 0 },
  ZZ: { MARKETING: 60_000, UTILITY: 20_000, AUTHENTICATION: 20_000, SERVICE: 0 },
};

/** SMS rate per 160-char segment, by provider then country. */
export const SMS_RATES: Record<string, Record<string, number>> = {
  africastalking: { NG: 21_000, GH: 19_000, KE: 8_000, UG: 24_000, TZ: 20_000, ZA: 26_000, ZZ: 60_000 },
  termii: { NG: 15_000, GH: 29_000, KE: 24_000, ZZ: 70_000 },
  twilio: { NG: 56_000, GH: 52_000, KE: 51_000, UG: 55_000, ZA: 31_000, GB: 44_000, US: 8_300, ZZ: 70_000 },
  log: { ZZ: 0 },
};

export const smsSegments = (text: string): number => {
  const unicode = [...text].some((ch) => ch.charCodeAt(0) > 127);
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  return text.length <= single ? 1 : Math.ceil(text.length / multi);
};

export function whatsappCost(country: string, category: keyof (typeof WHATSAPP_RATES)['NG'], overrides?: Record<string, number>): Money {
  const table = WHATSAPP_RATES[country] ?? WHATSAPP_RATES.ZZ!;
  return { currency: 'USD', micros: overrides?.[category] ?? table[category] };
}

export function smsCost(provider: string, country: string, segments: number, overrides?: Record<string, number>): Money {
  const table = SMS_RATES[provider] ?? {};
  const per = overrides?.[country] ?? table[country] ?? table.ZZ ?? 70_000;
  return { currency: 'USD', micros: per * Math.max(1, segments) };
}

/** Converts a USD estimate into the tenant's currency for display. `rateToUsd` is units of tenant currency per 1 USD. */
export const convertMicros = (m: Money, rateFromUsd: number): { currency: string; minor: number } => ({ currency: m.currency, minor: Math.round((m.micros / 1_000_000) * rateFromUsd * 100) });
