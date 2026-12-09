'use client';

/**
 * Fetch client for the external portals. Portal users are not tenant members: they hold an opaque portal token (kept in
 * sessionStorage per portal), never the member access token, and the API never accepts one where the other is expected.
 */
const BASE = '/api/v1';

export class PortalApiError extends Error {
  constructor(readonly status: number, readonly title: string, message: string, readonly slug?: string) {
    super(message);
  }
}

const key = (tenant: string, portal: string) => `kasuwa.portal.${tenant}.${portal}`;

export function getPortalToken(tenant: string, portal: string): string | null {
  try {
    return sessionStorage.getItem(key(tenant, portal));
  } catch {
    return null;
  }
}

export function setPortalToken(tenant: string, portal: string, token: string | null): void {
  try {
    if (token) sessionStorage.setItem(key(tenant, portal), token);
    else sessionStorage.removeItem(key(tenant, portal));
  } catch {
    /* private mode: the session simply will not survive a reload */
  }
}

type Init = { method?: string; body?: unknown; token?: string | null; raw?: { body: BodyInit; headers: Record<string, string> } };

export async function portalFetch<T>(path: string, init: Init = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json', ...(init.raw?.headers ?? {}) };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${BASE}${path}`, { method: init.method ?? 'GET', headers, body: init.raw ? init.raw.body : init.body !== undefined ? JSON.stringify(init.body) : undefined });
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => ({}))) as { data?: unknown; title?: string; detail?: string; type?: string };
  if (!res.ok) throw new PortalApiError(res.status, json.title ?? 'Error', json.detail ?? json.title ?? 'Request failed', json.type?.split('/').pop());
  return json as T;
}

export type PortalInfo = {
  name: string; kind: 'customer' | 'partner' | 'bpo'; slug: string; tenant: string;
  branding: { logoUrl?: string | null; accent?: string; radius?: string; title?: string; welcome?: string; supportEmail?: string };
  /** What the portal turns on for its users (Settings > Portals). Missing means on. */
  features?: { tickets?: boolean; help?: boolean; community?: boolean; assistant?: boolean; invoices?: boolean; contact?: boolean; callback?: boolean; chat?: boolean };
  signIn: { password: boolean; emailOtp: boolean; otpAfterPassword: boolean; sso: boolean; ssoLabel?: string | null };
  /** The workspace's published policies (Settings > Legal). */
  legal?: { privacyPolicyUrl: string | null; termsUrl: string | null };
};

export type PortalMe = {
  id: string; email: string; name: string; locale: string; role: string; kind: 'customer' | 'partner' | 'bpo'; permissions: string[];
  accountId: string | null; partnerId: string | null; programmeIds: string[]; capabilities: { support: boolean; invoices?: boolean; contact?: boolean; callback?: boolean; chat?: boolean; assistant?: boolean };
};

/** Allowed accent names (design tokens). Anything else falls back to the default primary. */
export const ACCENTS = ['blue', 'green', 'purple', 'orange', 'red', 'teal', 'pink', 'gray'] as const;
export const RADIUS: Record<string, string> = { none: '0px', sm: 'var(--k-radius-sm)', md: 'var(--k-radius)', lg: 'var(--k-radius-lg)' };

/** CSS variable overrides that re-point the primary colour at another tag token pair. Token references only, no raw colours. */
export function brandStyle(b: PortalInfo['branding']): Record<string, string> {
  const out: Record<string, string> = {};
  if (b.accent && (ACCENTS as readonly string[]).includes(b.accent)) {
    out['--k-primary'] = `var(--k-tag-${b.accent}-fg)`;
    out['--k-primary-hover'] = `var(--k-tag-${b.accent}-fg)`;
    out['--k-primary-subtle'] = `var(--k-tag-${b.accent}-bg)`;
    out['--k-primary-fg'] = `var(--k-tag-${b.accent}-fg)`;
  }
  if (b.radius && RADIUS[b.radius]) out['--k-radius'] = RADIUS[b.radius]!;
  return out;
}

/** Splits `/portal/<tenant>/<portal>/...rest` into the rest segments handled by PortalApp. */
export const portalHref = (tenant: string, portal: string, path = ''): string => `/portal/${encodeURIComponent(tenant)}/${encodeURIComponent(portal)}${path}`;
