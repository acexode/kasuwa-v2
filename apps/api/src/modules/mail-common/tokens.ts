/** Optional string config tokens; each service falls back to an env var when unbound. */
export const PUBLIC_BASE_URL = Symbol('S6_PUBLIC_BASE_URL');
export const INBOUND_DOMAIN = Symbol('S6_INBOUND_DOMAIN');
export const WEB_URL = Symbol('S6_WEB_URL');
