import { randomBytes, randomInt } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { DbService, row, type Tx } from '../../core/db/db.service';
import { forbidden, notFound, parse, ProblemException, unauthorized, unprocessable } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { DEFAULT_PASSWORD_POLICY, validatePassword } from '../security/lib/password-policy';
import { sha256 } from '../security/lib/tokens';
import { formatPortalToken, type PortalPrincipal } from './portal-auth';
import type { PortalKind } from './portal-roles';
import { portalUrl, INVITE_TTL_DAYS } from './portal.service';
import { authorizationUrl, defaultOidcClient, newPkce, OIDC_CLIENT, type OidcClient, type PortalSsoConfig } from './portal-sso';
import { LogPortalMail, PORTAL_MAIL_PORT, type PortalMailPort } from './ports';

export const SESSION_TTL_DAYS = 7;
export const OTP_TTL_MINUTES = 10;
export const MAX_OTP_ATTEMPTS = 5;
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

export const PORTAL_SSO_VERIFIER = Symbol('PORTAL_SSO_VERIFIER');
/** Verifies an OIDC id_token for a portal's SSO settings and returns the verified email. Replaceable in tests. */
export type SsoVerifier = (idToken: string, sso: { issuer: string; jwksUri: string; audience: string }) => Promise<{ email: string } | null>;
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
export const defaultSsoVerifier: SsoVerifier = async (idToken, sso) => {
  try {
    let jwks = jwksCache.get(sso.jwksUri);
    if (!jwks) jwksCache.set(sso.jwksUri, (jwks = createRemoteJWKSet(new URL(sso.jwksUri))));
    const { payload } = await jwtVerify(idToken, jwks, { issuer: sso.issuer, audience: sso.audience });
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : null;
    return email && payload.email_verified !== false ? { email } : null;
  } catch {
    return null;
  }
};

const emailSchema = z.string().trim().toLowerCase().email();
const passwordSchema = z.string().min(10).max(200);

type Resolved = { legal: { privacyPolicyUrl: string | null; termsUrl: string | null }; tenantId: string; tenantSlug: string; portalId: string; kind: PortalKind; name: string; slug: string; branding: Record<string, unknown>; auth: Record<string, unknown>; features: Record<string, boolean>; locale: string };
type UserRow = { id: string; email: string; name: string; password_hash: string | null; status: string; failed_logins: number; locked_until: string | null; portal_id: string };

// A fixed hash so unknown emails cost the same time as wrong passwords.
const DUMMY_HASH_PROMISE = hash('portal-dummy-password');

/** Public (pre-session) portal flows: resolve a portal, accept invitations, sign in, OTP, SSO, password reset, sessions. */
@Injectable()
export class PortalAuthService {
  constructor(
    private readonly dbs: DbService,
    @Optional() @Inject(PORTAL_MAIL_PORT) private readonly mail: PortalMailPort = new LogPortalMail(),
    @Optional() @Inject(PORTAL_SSO_VERIFIER) private readonly sso: SsoVerifier = defaultSsoVerifier,
    @Optional() private readonly crypto?: EncryptionService,
    @Optional() @Inject(OIDC_CLIENT) private readonly oidc: OidcClient = defaultOidcClient,
  ) {}

  private sys(tenantId: string): RequestContext {
    return systemContext(tenantId, { type: 'portal', id: '00000000-0000-0000-0000-000000000000' });
  }

  /** Resolves `/portal/public/:tenant/:portal` and also the custom-domain form (`host` query). Same 404 for every miss. */
  async resolve(tenantSlug: string, portalSlug: string): Promise<Resolved> {
    const t = await row<{ id: string; slug: string; status: string; settings: { logoUrl?: string; legal?: { privacyPolicyUrl?: string; termsUrl?: string } } }>(this.dbs.db, sql`select id, slug, status, settings from tenant where slug = ${tenantSlug.toLowerCase()}`);
    if (!t || t.status !== 'active') throw notFound('Portal not found');
    const p = await this.dbs.withTenantTx(this.sys(t.id), (tx) => row<{ id: string; kind: PortalKind; name: string; slug: string; branding: Record<string, unknown>; auth_settings: Record<string, unknown>; settings: { features?: Record<string, boolean> }; status: string }>(tx, sql`select id, kind, name, slug, branding, auth_settings, settings, status from portal where slug = ${portalSlug.toLowerCase()}`));
    if (!p || p.status !== 'active') throw notFound('Portal not found');
    const legal = { privacyPolicyUrl: t.settings?.legal?.privacyPolicyUrl ?? null, termsUrl: t.settings?.legal?.termsUrl ?? null };
    const logo = t.settings?.logoUrl ?? null; // portals without their own logo fall back to the workspace logo
    return { legal, tenantId: t.id, tenantSlug: t.slug, portalId: p.id, kind: p.kind, name: p.name, slug: p.slug, branding: logo && !p.branding.logoUrl ? { ...p.branding, logoUrl: logo } : p.branding, auth: p.auth_settings, features: p.settings?.features ?? {}, locale: 'en' };
  }

  async resolveHost(host: string): Promise<{ tenantSlug: string; portalSlug: string }> {
    const r = await this.dbs.withGlobalTx((g) => row<{ tenant_slug: string; portal_slug: string }>(g, sql`select tenant_slug, portal_slug from portal_domain_route where host = ${host.toLowerCase()}`));
    if (!r) throw notFound('Portal not found');
    return { tenantSlug: r.tenant_slug, portalSlug: r.portal_slug };
  }

  async info(tenantSlug: string, portalSlug: string) {
    const p = await this.resolve(tenantSlug, portalSlug);
    const a = p.auth as { password?: boolean; emailOtp?: boolean; otpAfterPassword?: boolean; sso?: unknown };
    return { name: p.name, kind: p.kind, slug: p.slug, tenant: p.tenantSlug, branding: p.branding, features: p.features, legal: p.legal, signIn: { password: a.password !== false, emailOtp: a.emailOtp !== false, otpAfterPassword: !!a.otpAfterPassword, sso: !!a.sso, ssoLabel: (a.sso as { label?: string } | null | undefined)?.label ?? null } };
  }

  private async newSession(tx: Tx, tenantId: string, userId: string, meta: { ip?: string; userAgent?: string }) {
    const secret = randomBytes(32).toString('base64url');
    const s = await row<{ id: string; expires_at: string }>(tx, sql`
      insert into portal_session (tenant_id, portal_user_id, token_hash, ip, user_agent, expires_at)
      values (${tenantId}, ${userId}, ${sha256(secret)}, ${meta.ip ?? null}, ${meta.userAgent?.slice(0, 300) ?? null}, now() + make_interval(days => ${SESSION_TTL_DAYS})) returning id, expires_at`);
    await tx.execute(sql`update portal_user set last_login_at = now(), failed_logins = 0, locked_until = null where id = ${userId}`);
    return { accessToken: formatPortalToken(tenantId, secret), expiresAt: new Date(s!.expires_at).toISOString() };
  }

  private async findUser(tx: Tx, portalId: string, email: string): Promise<UserRow | undefined> {
    return row<UserRow>(tx, sql`select id, email, name, password_hash, status, failed_logins, locked_until, portal_id from portal_user where portal_id = ${portalId} and lower(email) = ${email} for update`);
  }

  /** Accepts an invitation (or a password-reset link): sets the password and signs in. */
  async acceptInvite(tenantSlug: string, portalSlug: string, input: unknown, meta: { ip?: string; userAgent?: string }) {
    const body = parse(z.object({ token: z.string().min(20).max(200), password: passwordSchema, name: z.string().trim().max(120).optional() }), input);
    const p = await this.resolve(tenantSlug, portalSlug);
    const problems = validatePassword(DEFAULT_PASSWORD_POLICY, body.password);
    if (problems.length) throw unprocessable('Password is too weak', problems.map((m: string) => ({ field: 'password', message: m })));
    const pwHash = await hash(body.password);
    return this.dbs.withTenantTx(this.sys(p.tenantId), async (tx) => {
      const inv = await row<{ id: string; portal_user_id: string }>(tx, sql`
        select id, portal_user_id from portal_invitation where token_hash = ${sha256(body.token)} and portal_id = ${p.portalId} and accepted_at is null and expires_at > now() for update`);
      if (!inv) throw new ProblemException(410, 'Gone', 'This link has expired or was already used', undefined, 'link-expired');
      const u = await row<{ status: string }>(tx, sql`select status from portal_user where id = ${inv.portal_user_id} for update`);
      if (!u || u.status === 'disabled') throw forbidden('This account is disabled');
      await tx.execute(sql`update portal_invitation set accepted_at = now() where id = ${inv.id}`);
      await tx.execute(sql`update portal_user set password_hash = ${pwHash}, status = 'active', name = coalesce(nullif(${body.name ?? ''}, ''), name), updated_at = now() where id = ${inv.portal_user_id}`);
      await tx.execute(sql`update portal_session set revoked_at = now() where portal_user_id = ${inv.portal_user_id} and revoked_at is null`);
      return this.newSession(tx, p.tenantId, inv.portal_user_id, meta);
    });
  }

  private async sendOtp(tx: Tx, tenantId: string, userId: string, email: string, portalName: string, purpose: 'login' | 'mfa'): Promise<string> {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await tx.execute(sql`update portal_otp set consumed_at = now() where portal_user_id = ${userId} and consumed_at is null`);
    const o = await row<{ id: string }>(tx, sql`insert into portal_otp (tenant_id, portal_user_id, code_hash, purpose, expires_at)
      values (${tenantId}, ${userId}, ${sha256(`${userId}:${code}`)}, ${purpose}, now() + make_interval(mins => ${OTP_TTL_MINUTES})) returning id`);
    await this.mail.send({ to: email, subject: `${portalName} sign-in code`, text: `Your sign-in code is ${code}. It expires in ${OTP_TTL_MINUTES} minutes. If you did not ask for it, ignore this email.` });
    return o!.id;
  }

  private lockedError(): ProblemException {
    return new ProblemException(429, 'Too Many Requests', 'Too many failed attempts. Try again later.', undefined, 'locked');
  }

  async login(tenantSlug: string, portalSlug: string, input: unknown, meta: { ip?: string; userAgent?: string }) {
    const body = parse(z.object({ email: emailSchema, password: z.string().min(1).max(200) }), input);
    const p = await this.resolve(tenantSlug, portalSlug);
    if ((p.auth as { password?: boolean }).password === false) throw forbidden('Password sign-in is turned off for this portal');
    const otpAfter = !!(p.auth as { otpAfterPassword?: boolean }).otpAfterPassword;
    const dummy = await DUMMY_HASH_PROMISE;
    const outcome = await this.dbs.withTenantTx(this.sys(p.tenantId), async (tx) => {
      const u = await this.findUser(tx, p.portalId, body.email);
      if (u?.locked_until && new Date(u.locked_until) > new Date()) return { kind: 'locked' as const };
      const ok = await verify(u?.password_hash ?? dummy, body.password).catch(() => false);
      if (!u || !ok || u.status !== 'active') {
        if (u && u.status === 'active') {
          const failures = u.failed_logins + 1;
          await tx.execute(sql`update portal_user set failed_logins = ${failures}, locked_until = ${failures >= MAX_FAILED_LOGINS ? sql`now() + make_interval(mins => ${LOCK_MINUTES})` : sql`null`} where id = ${u.id}`);
        }
        return { kind: 'bad' as const };
      }
      if (otpAfter) return { kind: 'otp' as const, challengeId: await this.sendOtp(tx, p.tenantId, u.id, u.email, p.name, 'mfa') };
      return { kind: 'ok' as const, session: await this.newSession(tx, p.tenantId, u.id, meta) };
    });
    if (outcome.kind === 'locked') throw this.lockedError();
    if (outcome.kind === 'bad') throw unauthorized('Invalid email or password');
    if (outcome.kind === 'otp') return { status: 'otp_required' as const, challengeId: outcome.challengeId };
    return { status: 'ok' as const, ...outcome.session };
  }

  /** Always answers the same way so the endpoint does not reveal which emails have access. */
  async requestOtp(tenantSlug: string, portalSlug: string, input: unknown): Promise<void> {
    const body = parse(z.object({ email: emailSchema }), input);
    const p = await this.resolve(tenantSlug, portalSlug);
    if ((p.auth as { emailOtp?: boolean }).emailOtp === false) return;
    await this.dbs.withTenantTx(this.sys(p.tenantId), async (tx) => {
      const u = await this.findUser(tx, p.portalId, body.email);
      if (!u || u.status !== 'active') return;
      const recent = await row<{ n: number }>(tx, sql`select count(*)::int as n from portal_otp where portal_user_id = ${u.id} and created_at > now() - interval '1 hour'`);
      if ((recent?.n ?? 0) >= 5) return;
      await this.sendOtp(tx, p.tenantId, u.id, u.email, p.name, 'login');
    });
  }

  async verifyOtp(tenantSlug: string, portalSlug: string, input: unknown, meta: { ip?: string; userAgent?: string }) {
    const body = parse(z.object({ email: emailSchema, code: z.string().regex(/^\d{6}$/) }), input);
    const p = await this.resolve(tenantSlug, portalSlug);
    const outcome = await this.dbs.withTenantTx(this.sys(p.tenantId), async (tx) => {
      const u = await this.findUser(tx, p.portalId, body.email);
      if (!u || u.status !== 'active') return null;
      if (u.locked_until && new Date(u.locked_until) > new Date()) return 'locked' as const;
      const o = await row<{ id: string; code_hash: string; attempts: number }>(tx, sql`
        select id, code_hash, attempts from portal_otp where portal_user_id = ${u.id} and consumed_at is null and expires_at > now() order by created_at desc limit 1 for update`);
      if (!o) return null;
      if (o.attempts >= MAX_OTP_ATTEMPTS) return null;
      if (o.code_hash !== sha256(`${u.id}:${body.code}`)) {
        await tx.execute(sql`update portal_otp set attempts = attempts + 1 where id = ${o.id}`);
        return null;
      }
      await tx.execute(sql`update portal_otp set consumed_at = now() where id = ${o.id}`);
      return this.newSession(tx, p.tenantId, u.id, meta);
    });
    if (outcome === 'locked') throw this.lockedError();
    if (!outcome) throw unauthorized('Invalid or expired code');
    return outcome;
  }

  private ssoConfig(p: Resolved): PortalSsoConfig | null {
    return (p.auth as { sso?: PortalSsoConfig | null }).sso ?? null;
  }

  /** OIDC id_token exchange (older flow, the browser already holds the token): the user must already exist and be active. */
  async ssoExchange(tenantSlug: string, portalSlug: string, input: unknown, meta: { ip?: string; userAgent?: string }) {
    const body = parse(z.object({ idToken: z.string().min(20).max(8000) }), input);
    const p = await this.resolve(tenantSlug, portalSlug);
    const cfg = this.ssoConfig(p);
    if (!cfg) throw forbidden('Single sign-on is not set up for this portal');
    if (!cfg.jwksUri || !cfg.audience) throw forbidden('This portal uses the redirect sign-in flow');
    const claims = await this.sso(body.idToken, { issuer: cfg.issuer, jwksUri: cfg.jwksUri, audience: cfg.audience });
    if (!claims) throw unauthorized('Single sign-on failed');
    return this.ssoSession(p, claims.email, meta);
  }

  private ssoSession(p: Resolved, email: string, meta: { ip?: string; userAgent?: string }) {
    return this.dbs.withTenantTx(this.sys(p.tenantId), async (tx) => {
      const u = await this.findUser(tx, p.portalId, email);
      if (!u || u.status !== 'active') throw unauthorized('Single sign-on failed');
      return this.newSession(tx, p.tenantId, u.id, meta);
    });
  }

  private requireCrypto(): EncryptionService {
    if (!this.crypto) throw new ProblemException(503, 'Service Unavailable', 'Single sign-on needs the workspace encryption key', undefined, 'not-available');
    return this.crypto;
  }

  private redirectUri(p: Resolved): string {
    return portalUrl(p.tenantSlug, p.slug, '/sso/callback');
  }

  /** Step 1 of the redirect flow: where to send the browser. The state is sealed so nothing has to be stored server-side. */
  async ssoStart(tenantSlug: string, portalSlug: string, input: unknown): Promise<{ url: string; state: string }> {
    const body = parse(z.object({ returnTo: z.string().max(300).regex(/^\/[^/\\]/).optional() }), input ?? {});
    const p = await this.resolve(tenantSlug, portalSlug);
    const cfg = this.ssoConfig(p);
    if (!cfg?.clientId || !cfg.clientSecretEnc) throw forbidden('Single sign-on is not set up for this portal');
    let meta;
    try {
      meta = await this.oidc.discover(cfg.issuer);
    } catch (e) {
      throw new ProblemException(502, 'Bad Gateway', `Single sign-on provider unavailable: ${(e as Error).message}`, undefined, 'sso-provider');
    }
    const pkce = newPkce();
    const nonce = randomBytes(16).toString('base64url');
    const state = this.requireCrypto().encrypt(JSON.stringify({ t: p.tenantSlug, p: p.slug, n: nonce, v: pkce.verifier, e: Date.now() + 10 * 60_000, r: body.returnTo ?? null, k: randomBytes(8).toString('hex') }));
    return { url: authorizationUrl(meta, { clientId: cfg.clientId, redirectUri: this.redirectUri(p), state, nonce, challenge: pkce.challenge }), state };
  }

  /** Step 2: the provider sent the browser back with a code. Only an existing, active portal user gets a session. */
  async ssoCallback(tenantSlug: string, portalSlug: string, input: unknown, meta: { ip?: string; userAgent?: string }) {
    const body = parse(z.object({ code: z.string().min(1).max(4000), state: z.string().min(20).max(4000) }), input);
    const p = await this.resolve(tenantSlug, portalSlug);
    const cfg = this.ssoConfig(p);
    if (!cfg?.clientId || !cfg.clientSecretEnc) throw forbidden('Single sign-on is not set up for this portal');
    const crypto = this.requireCrypto();
    let st: { t: string; p: string; n: string; v: string; e: number; r: string | null };
    try {
      st = JSON.parse(crypto.decrypt(body.state)) as typeof st;
    } catch {
      throw unauthorized('Single sign-on failed');
    }
    if (st.e < Date.now() || st.t !== p.tenantSlug || st.p !== p.slug) throw unauthorized('The sign-in attempt expired. Please try again.');
    let claims;
    try {
      claims = await this.oidc.exchange({ meta: await this.oidc.discover(cfg.issuer), clientId: cfg.clientId, clientSecret: crypto.decrypt(cfg.clientSecretEnc), code: body.code, redirectUri: this.redirectUri(p), verifier: st.v, nonce: st.n });
    } catch {
      throw unauthorized('Single sign-on failed');
    }
    // An address the provider has not verified proves nothing about who is signing in.
    if (!claims.email || claims.emailVerified === false) throw unauthorized('Single sign-on failed');
    return { ...(await this.ssoSession(p, claims.email, meta)), returnTo: st.r };
  }

  /** For the admin "Test connection" button: can the provider's discovery document be read? */
  async ssoDiscover(issuer: string) {
    const m = await this.oidc.discover(issuer);
    return { issuer: m.issuer, authorizationEndpoint: m.authorization_endpoint, tokenEndpoint: m.token_endpoint };
  }

  async forgotPassword(tenantSlug: string, portalSlug: string, input: unknown): Promise<void> {
    const body = parse(z.object({ email: emailSchema }), input);
    const p = await this.resolve(tenantSlug, portalSlug);
    const token = randomBytes(32).toString('base64url');
    const email = await this.dbs.withTenantTx(this.sys(p.tenantId), async (tx) => {
      const u = await this.findUser(tx, p.portalId, body.email);
      if (!u || u.status === 'disabled') return null;
      const recent = await row<{ n: number }>(tx, sql`select count(*)::int as n from portal_invitation where portal_user_id = ${u.id} and created_at > now() - interval '1 hour'`);
      if ((recent?.n ?? 0) >= 5) return null;
      await tx.execute(sql`update portal_invitation set expires_at = now() where portal_user_id = ${u.id} and accepted_at is null and expires_at > now()`);
      await tx.execute(sql`insert into portal_invitation (tenant_id, portal_id, portal_user_id, token_hash, expires_at)
        values (${p.tenantId}, ${p.portalId}, ${u.id}, ${sha256(token)}, now() + interval '1 hour')`);
      return u.email;
    });
    if (email) await this.mail.send({ to: email, subject: `Reset your ${p.name} password`, text: `Open this link to choose a new password: ${portalUrl(p.tenantSlug, p.slug, `/accept?token=${token}`)}\n\nThe link expires in 1 hour.` });
  }

  async logout(principal: PortalPrincipal): Promise<void> {
    await this.dbs.withTenantTx(this.sys(principal.tenantId), (tx) => tx.execute(sql`update portal_session set revoked_at = now() where id = ${principal.sessionId}`));
  }

  async changePassword(principal: PortalPrincipal, input: unknown) {
    const body = parse(z.object({ currentPassword: z.string().min(1).max(200), newPassword: passwordSchema }), input);
    const problems = validatePassword(DEFAULT_PASSWORD_POLICY, body.newPassword);
    if (problems.length) throw unprocessable('Password is too weak', problems.map((m: string) => ({ field: 'newPassword', message: m })));
    const pwHash = await hash(body.newPassword);
    await this.dbs.withTenantTx(this.sys(principal.tenantId), async (tx) => {
      const u = await row<{ password_hash: string | null }>(tx, sql`select password_hash from portal_user where id = ${principal.portalUserId} for update`);
      if (!u?.password_hash || !(await verify(u.password_hash, body.currentPassword).catch(() => false))) throw unauthorized('Current password is wrong');
      await tx.execute(sql`update portal_user set password_hash = ${pwHash}, updated_at = now() where id = ${principal.portalUserId}`);
      await tx.execute(sql`update portal_session set revoked_at = now() where portal_user_id = ${principal.portalUserId} and id <> ${principal.sessionId} and revoked_at is null`);
    });
  }
}

export { INVITE_TTL_DAYS };
