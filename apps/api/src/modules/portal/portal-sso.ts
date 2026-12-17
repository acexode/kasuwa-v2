import { safeFetch } from '../../core/http/ssrf';
import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';

/** What a portal stores for sign-in with an OpenID Connect provider. The secret is only ever kept encrypted. */
export type PortalSsoConfig = {
  issuer: string;
  clientId: string;
  clientSecretEnc?: string;
  label?: string;
  /** Older shape: the browser already holds an id_token and posts it (no redirect flow). */
  jwksUri?: string;
  audience?: string;
};

export type OidcMetadata = { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string };

/** The network side of OIDC, replaceable in tests. */
export type OidcClient = {
  discover(issuer: string): Promise<OidcMetadata>;
  /** Exchanges the authorisation code and returns the verified claims. */
  exchange(input: { meta: OidcMetadata; clientId: string; clientSecret: string; code: string; redirectUri: string; verifier: string; nonce: string }): Promise<{ email: string | null; emailVerified: boolean | null; name: string | null }>;
};
export const OIDC_CLIENT = Symbol('OIDC_CLIENT');

const metaCache = new Map<string, { at: number; meta: OidcMetadata }>();
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const META_TTL_MS = 10 * 60_000;

/** Identity-provider calls are SSRF-guarded; plain localhost is allowed outside production for local IdP testing. */
const ssoFetch = (url: string, init: Parameters<typeof safeFetch>[1]): Promise<Response> => {
  const host = new URL(url).hostname;
  if (process.env.NODE_ENV !== 'production' && (host === 'localhost' || host === '127.0.0.1')) {
    return fetch(url, { method: init?.method, headers: init?.headers, body: init?.body as string | undefined, signal: AbortSignal.timeout(init?.timeoutMs ?? 8000) });
  }
  return safeFetch(url, { ...init, httpsOnly: true });
};

const asHttps = (u: unknown, what: string): string => {
  if (typeof u !== 'string') throw new Error(`The provider did not publish ${what}`);
  const url = new URL(u);
  if (url.protocol !== 'https:' && !(url.hostname === 'localhost' || url.hostname === '127.0.0.1')) throw new Error(`${what} must use https`);
  return u;
};

export const defaultOidcClient: OidcClient = {
  async discover(issuer) {
    const hit = metaCache.get(issuer);
    if (hit && Date.now() - hit.at < META_TTL_MS) return hit.meta;
    const res = await ssoFetch(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, { timeoutMs: 8000 });
    if (!res.ok) throw new Error(`The provider's discovery document answered ${res.status}`);
    const j = (await res.json()) as Record<string, unknown>;
    if (typeof j.issuer !== 'string' || j.issuer.replace(/\/$/, '') !== issuer.replace(/\/$/, '')) throw new Error('The provider reports a different issuer');
    const meta: OidcMetadata = {
      issuer: j.issuer,
      authorization_endpoint: asHttps(j.authorization_endpoint, 'an authorization endpoint'),
      token_endpoint: asHttps(j.token_endpoint, 'a token endpoint'),
      jwks_uri: asHttps(j.jwks_uri, 'a JWKS address'),
    };
    metaCache.set(issuer, { at: Date.now(), meta });
    return meta;
  },
  async exchange({ meta, clientId, clientSecret, code, redirectUri, verifier, nonce }) {
    const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret, code_verifier: verifier });
    const res = await ssoFetch(meta.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: body.toString(), timeoutMs: 8000 });
    if (!res.ok) throw new Error(`The provider refused the code (${res.status})`);
    const tok = (await res.json()) as { id_token?: string };
    if (!tok.id_token) throw new Error('The provider returned no id_token');
    let jwks = jwksCache.get(meta.jwks_uri);
    if (!jwks) jwksCache.set(meta.jwks_uri, (jwks = createRemoteJWKSet(new URL(meta.jwks_uri))));
    const { payload } = await jwtVerify(tok.id_token, jwks, { issuer: meta.issuer, audience: clientId });
    if (payload.nonce !== nonce) throw new Error('Nonce mismatch');
    return {
      email: typeof payload.email === 'string' ? payload.email.toLowerCase() : null,
      emailVerified: typeof payload.email_verified === 'boolean' ? payload.email_verified : null,
      name: typeof payload.name === 'string' ? payload.name : null,
    };
  },
};

/** PKCE (RFC 7636) verifier and its S256 challenge. */
export function newPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function authorizationUrl(meta: OidcMetadata, p: { clientId: string; redirectUri: string; state: string; nonce: string; challenge: string }): string {
  const u = new URL(meta.authorization_endpoint);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', p.clientId);
  u.searchParams.set('redirect_uri', p.redirectUri);
  u.searchParams.set('scope', 'openid email profile');
  u.searchParams.set('state', p.state);
  u.searchParams.set('nonce', p.nonce);
  u.searchParams.set('code_challenge', p.challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  return u.toString();
}
