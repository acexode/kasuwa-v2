import { isAppleMailUserAgent } from './ua-parse';

export type EventEnrichment = { country: string | null; region: string | null; city: string | null; isAppleMpp: boolean };

type Headers = Record<string, string | string[] | undefined>;
const h = (headers: Headers, name: string): string | null => {
  const v = headers[name];
  const s = Array.isArray(v) ? v[0] : v;
  return s?.trim() ? s.trim() : null;
};
const decode = (s: string | null): string | null => {
  if (!s) return null;
  try { return decodeURIComponent(s); } catch { return s; }
};

/**
 * Location of an open or click, WITHOUT keeping the IP address. The deployment's edge (Cloudflare, CloudFront, Vercel, or a
 * reverse proxy with a GeoIP module) resolves the IP and sends coarse location headers; we copy only those. If no such
 * header is present the location stays empty ("Unknown") rather than being guessed from the address. Country is kept
 * everywhere; city only when the edge supplies it, and it can be switched off with CAMPAIGN_GEO_CITY=off.
 */
export function enrichEvent(headers: Headers, userAgent: string | null, env: { cityOff?: boolean } = { cityOff: process.env.CAMPAIGN_GEO_CITY === 'off' }): EventEnrichment {
  const country = (h(headers, 'cf-ipcountry') ?? h(headers, 'cloudfront-viewer-country') ?? h(headers, 'x-vercel-ip-country') ?? h(headers, 'x-country-code') ?? '').toUpperCase();
  const validCountry = /^[A-Z]{2}$/.test(country) && country !== 'XX' && country !== 'T1' ? country : null;
  const region = decode(h(headers, 'cf-region') ?? h(headers, 'cloudfront-viewer-country-region-name') ?? h(headers, 'x-vercel-ip-country-region') ?? h(headers, 'x-region'));
  const city = env.cityOff ? null : decode(h(headers, 'cf-ipcity') ?? h(headers, 'cloudfront-viewer-city') ?? h(headers, 'x-vercel-ip-city') ?? h(headers, 'x-city'));
  return { country: validCountry, region: validCountry ? region : null, city: validCountry ? city : null, isAppleMpp: isAppleMailUserAgent(userAgent) };
}
