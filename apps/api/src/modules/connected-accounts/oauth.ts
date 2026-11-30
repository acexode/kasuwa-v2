import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FetchFn } from '../messaging/sync/http';

export type OAuthProvider = 'google' | 'microsoft';

export type OAuthConfig = {
  google: { clientId: string; clientSecret: string };
  microsoft: { clientId: string; clientSecret: string; tenant: string };
  redirectBase: string;
  stateSecret: string;
};

export function oauthConfigFromEnv(env: NodeJS.ProcessEnv = process.env): OAuthConfig {
  return {
    google: { clientId: env.GOOGLE_CLIENT_ID ?? '', clientSecret: env.GOOGLE_CLIENT_SECRET ?? '' },
    microsoft: { clientId: env.MICROSOFT_CLIENT_ID ?? '', clientSecret: env.MICROSOFT_CLIENT_SECRET ?? '', tenant: env.MICROSOFT_TENANT ?? 'common' },
    redirectBase: env.OAUTH_REDIRECT_BASE ?? 'http://localhost:4100',
    stateSecret: env.ENCRYPTION_KEY ?? '',
  };
}

export type Capability = 'mail' | 'calendar';

const SCOPES: Record<OAuthProvider, Record<Capability, string[]>> = {
  google: {
    mail: ['https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/gmail.send'],
    calendar: ['https://www.googleapis.com/auth/calendar'],
  },
  microsoft: {
    mail: ['Mail.ReadWrite', 'Mail.Send'],
    calendar: ['Calendars.ReadWrite'],
  },
};

const BASE_SCOPES: Record<OAuthProvider, string[]> = {
  google: ['openid', 'email', 'profile'],
  microsoft: ['openid', 'email', 'profile', 'offline_access', 'User.Read'],
};

export type StatePayload = { tenantId: string; memberId: string | null; provider: OAuthProvider; capabilities: Capability[]; scope: 'user' | 'tenant'; exp: number; nonce: string };

export type OAuthTokens = { accessToken: string; refreshToken: string | null; expiresAt: Date; scopes: string[] };

export class OAuthService {
  constructor(private readonly cfg: OAuthConfig, private readonly fetchFn: FetchFn = fetch) {}

  redirectUri(provider: OAuthProvider): string {
    return `${this.cfg.redirectBase}/api/v1/connected-accounts/oauth/${provider}/callback`;
  }

  signState(p: Omit<StatePayload, 'exp' | 'nonce'>, ttlMs = 10 * 60_000): string {
    const body = Buffer.from(JSON.stringify({ ...p, exp: Date.now() + ttlMs, nonce: randomBytes(8).toString('hex') } satisfies StatePayload)).toString('base64url');
    return `${body}.${createHmac('sha256', this.cfg.stateSecret).update(body).digest('base64url')}`;
  }

  verifyState(state: string): StatePayload {
    const [body, sig] = state.split('.');
    if (!body || !sig) throw new Error('Invalid OAuth state');
    const expected = createHmac('sha256', this.cfg.stateSecret).update(body).digest();
    const given = Buffer.from(sig, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Error('Invalid OAuth state');
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as StatePayload;
    if (payload.exp < Date.now()) throw new Error('OAuth state expired');
    return payload;
  }

  authorizeUrl(provider: OAuthProvider, capabilities: Capability[], state: string, loginHint?: string): string {
    const scopes = [...BASE_SCOPES[provider], ...capabilities.flatMap((c) => SCOPES[provider][c])];
    const c = this.cfg[provider];
    if (!c.clientId) throw new Error(`${provider} OAuth is not configured`);
    const qs = new URLSearchParams({ client_id: c.clientId, redirect_uri: this.redirectUri(provider), response_type: 'code', scope: scopes.join(' '), state });
    if (loginHint) qs.set('login_hint', loginHint);
    if (provider === 'google') {
      qs.set('access_type', 'offline');
      qs.set('prompt', 'consent');
    }
    const base = provider === 'google'
      ? 'https://accounts.google.com/o/oauth2/v2/auth'
      : `https://login.microsoftonline.com/${this.cfg.microsoft.tenant}/oauth2/v2.0/authorize`;
    return `${base}?${qs}`;
  }

  private tokenUrl(provider: OAuthProvider): string {
    return provider === 'google' ? 'https://oauth2.googleapis.com/token' : `https://login.microsoftonline.com/${this.cfg.microsoft.tenant}/oauth2/v2.0/token`;
  }

  private async tokenRequest(provider: OAuthProvider, params: Record<string, string>): Promise<OAuthTokens & { idToken?: string }> {
    const c = this.cfg[provider];
    const res = await this.fetchFn(this.tokenUrl(provider), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...params }),
    });
    const j = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; id_token?: string; error?: string };
    if (!res.ok || !j.access_token) {
      const err = new Error(`OAuth token error: ${j.error ?? res.status}`) as Error & { invalidGrant?: boolean };
      err.invalidGrant = j.error === 'invalid_grant';
      throw err;
    }
    return {
      accessToken: j.access_token,
      refreshToken: j.refresh_token ?? null,
      expiresAt: new Date(Date.now() + (j.expires_in ?? 3600) * 1000),
      scopes: (j.scope ?? '').split(' ').filter(Boolean),
      idToken: j.id_token,
    };
  }

  /** Exchanges the callback code and resolves the mailbox address (from the id_token, falling back to the profile API). */
  async exchangeCode(provider: OAuthProvider, code: string): Promise<OAuthTokens & { email: string; name: string | null }> {
    const t = await this.tokenRequest(provider, { grant_type: 'authorization_code', code, redirect_uri: this.redirectUri(provider) });
    let email: string | undefined;
    let name: string | null = null;
    if (t.idToken) {
      const claims = JSON.parse(Buffer.from(t.idToken.split('.')[1] ?? '', 'base64url').toString('utf8') || '{}') as { email?: string; preferred_username?: string; name?: string };
      email = claims.email ?? claims.preferred_username;
      name = claims.name ?? null;
    }
    if (!email) {
      const url = provider === 'google' ? 'https://www.googleapis.com/oauth2/v3/userinfo' : 'https://graph.microsoft.com/v1.0/me';
      const me = (await (await this.fetchFn(url, { headers: { authorization: `Bearer ${t.accessToken}` } })).json()) as { email?: string; mail?: string; userPrincipalName?: string; name?: string; displayName?: string };
      email = me.email ?? me.mail ?? me.userPrincipalName;
      name = me.name ?? me.displayName ?? null;
    }
    if (!email) throw new Error('Could not determine the account email address');
    const { idToken: _idToken, ...tokens } = t;
    return { ...tokens, email: email.toLowerCase(), name };
  }

  refresh(provider: OAuthProvider, refreshToken: string): Promise<OAuthTokens> {
    return this.tokenRequest(provider, { grant_type: 'refresh_token', refresh_token: refreshToken });
  }
}
