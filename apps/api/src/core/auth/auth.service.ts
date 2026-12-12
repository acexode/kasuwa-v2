import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { uuidv7 } from '@kasuwa/shared';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService, row, rows, toDate, type Tx } from '../db/db.service';
import { badRequest, conflict, ProblemException, unauthorized } from '../http/problem';
import { CreateTenantSchema, ProvisioningService, type ProvisionedTenant } from '../tenancy/provisioning.service';
import { AuthStrategyRegistry } from './auth-strategy';
import { JwtKeysService } from './jwt-keys.service';

const Email = z.string().trim().toLowerCase().email().max(320);
const Password = z.string().min(8, 'Use at least 8 characters').max(128);

export const SignupSchema = z.object({
  email: Email,
  password: Password,
  name: z.string().trim().min(1).max(200),
  /** Sign-up creates the account only; the first workspace is created on the next screen. Still accepted for API callers. */
  tenant: CreateTenantSchema.optional(),
  /** International format, e.g. +2348012345678. Spaces and dashes are tolerated and removed. */
  phone: z.string().trim().transform((v) => v.replace(/[\s-]/g, '')).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, 'Use international format, e.g. +2348012345678')).optional(),
  acceptTerms: z.literal(true, { message: 'You must accept the terms of service and privacy policy' }),
  locale: z.string().min(2).max(10).optional(),
  timeZone: z.string().max(64).optional(),
});
export const LoginSchema = z.object({
  email: Email,
  password: z.string().min(1).max(128),
  /** Optional tenant slug the user is signing in to; the session is then scoped to it (when the user is a member). */
  tenant: z.string().trim().toLowerCase().max(64).optional(),
});

export type ClientMeta = { userAgent?: string; ip?: string };
export type SessionTokens = { accessToken: string; refreshToken: string; expiresIn: number; sessionId?: string };
/** Runs after a successful signup or login (the session exists). Used e.g. to auto-join members by approved email domain. */
export type PostAuthEvent = {
  type: 'signup' | 'login';
  userId: string;
  email: string;
  /** The tenant created by a signup, or the tenant chosen at login. */
  tenantId?: string;
  sessionId?: string;
  meta: ClientMeta;
};
export type PostAuthHook = { readonly name: string; run(event: PostAuthEvent): Promise<void> | void };
export type SessionOptions = { tenantId?: string | null; authMethod?: string };

export type LoginResult = { tokens: SessionTokens } | { challenge: { type: string; token: string; methods?: { code: boolean; sms: boolean } } };

const hashToken = (t: string): string => createHash('sha256').update(t).digest('hex');
// Verified against when the email is unknown, so timing does not reveal which emails exist.
const dummyHash: Promise<string> = hash('not-a-real-password');
const REVOKED = Symbol('revoked');

type UserRow = { id: string; email: string; password_hash: string; name: string; locale: string; time_zone: string };

@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);
  private readonly postAuthHooks: PostAuthHook[] = [];

  constructor(
    private readonly dbs: DbService,
    private readonly keys: JwtKeysService,
    private readonly provisioning: ProvisioningService,
    private readonly registry: AuthStrategyRegistry,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Registers a hook run (awaited, errors logged and swallowed) after every signup and completed login. */
  registerPostAuthHook(hook: PostAuthHook): void {
    if (this.postAuthHooks.some((h) => h.name === hook.name)) throw new Error(`Post-auth hook "${hook.name}" already registered`);
    this.postAuthHooks.push(hook);
  }

  /** Public so 2FA/SSO flows that finish a login themselves can fire the hooks too. */
  async runPostAuthHooks(event: PostAuthEvent): Promise<void> {
    for (const h of this.postAuthHooks) {
      try {
        await h.run(event);
      } catch (e) {
        this.log.error(`post-auth hook ${h.name} failed: ${(e as Error).message}`);
      }
    }
  }

  async signup(raw: unknown, meta: ClientMeta): Promise<{ tokens: SessionTokens; tenant: ProvisionedTenant | null; userId: string }> {
    const parsed = SignupSchema.safeParse(raw);
    if (!parsed.success) throw badRequest('Invalid signup', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const input = parsed.data;
    const userId = uuidv7();
    const tenantId = input.tenant ? uuidv7() : undefined;
    const passwordHash = await hash(input.password);
    const locale = input.locale ?? input.tenant?.defaultLocale ?? 'en';
    const timeZone = input.timeZone ?? input.tenant?.defaultTimeZone ?? 'Africa/Lagos';

    const createUser = async (tx: Tx) => {
      const exists = await row(tx, sql`select 1 from "user" where lower(email) = ${input.email}`);
      if (exists) throw conflict('An account with this email already exists', [{ field: 'email', message: 'Already registered' }]);
      await tx.execute(sql`insert into "user" (id, email, password_hash, name, phone, terms_accepted_at, locale, locale_chosen, time_zone)
        values (${userId}, ${input.email}, ${passwordHash}, ${input.name}, ${input.phone ?? null}, now(), ${locale}, ${input.locale !== undefined}, ${timeZone})`);
    };
    let tenant: ProvisionedTenant | null = null;
    if (input.tenant && tenantId) {
      const tenantInput = input.tenant;
      tenant = await this.dbs.withTenantTx(this.provisioning.provisioningContext(tenantId, userId), async (tx) => {
        await createUser(tx);
        return this.provisioning.createTenant(tx, tenantId, userId, tenantInput);
      });
    } else {
      await this.dbs.withGlobalTx(createUser);
    }
    const tokens = await this.createSession(userId, meta, { tenantId });
    await this.runPostAuthHooks({ type: 'signup', userId, email: input.email, tenantId, sessionId: tokens.sessionId, meta });
    return { tokens, tenant, userId };
  }

  /** An existing user creates another tenant (tenant switcher: "new workspace"). */
  async createTenantFor(userId: string, raw: unknown): Promise<ProvisionedTenant> {
    const tenantId = uuidv7();
    return this.dbs.withTenantTx(this.provisioning.provisioningContext(tenantId, userId), (tx) => this.provisioning.createTenant(tx, tenantId, userId, raw as never));
  }

  async login(raw: unknown, meta: ClientMeta): Promise<LoginResult> {
    const parsed = LoginSchema.safeParse(raw);
    if (!parsed.success) throw badRequest('Invalid login', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const { email, password, tenant: tenantSlug } = parsed.data;
    const user = await row<UserRow>(this.dbs.db, sql`select * from "user" where lower(email) = ${email}`);
    const ok = await verify(user?.password_hash ?? (await dummyHash), password).catch(() => false);
    if (!user || !ok) throw unauthorized('Incorrect email or password');

    for (const hook of this.registry.loginHooks) {
      const challenge = await hook.beforeSession({ id: user.id, email: user.email });
      if (challenge) return { challenge };
    }
    const tenantId = tenantSlug ? await this.memberTenantId(user.id, tenantSlug) : undefined;
    const tokens = await this.createSession(user.id, meta, { tenantId });
    await this.runPostAuthHooks({ type: 'login', userId: user.id, email: user.email, tenantId, sessionId: tokens.sessionId, meta });
    return { tokens };
  }

  private async memberTenantId(userId: string, slug: string): Promise<string | undefined> {
    const r = await this.dbs.withUserTx(userId, (tx) =>
      row<{ id: string }>(tx, sql`select t.id from tenant t join tenant_member m on m.tenant_id = t.id
        where m.user_id = ${userId} and m.status = 'active' and lower(t.slug) = ${slug}`),
    );
    return r?.id;
  }


  /** Issues a session. Exposed so S1's 2FA/SSO flows can finish a login. */
  async createSession(userId: string, meta: ClientMeta, opts: SessionOptions = {}): Promise<SessionTokens> {
    const sessionId = uuidv7();
    const refreshToken = randomBytes(32).toString('base64url');
    const expires = new Date(Date.now() + this.config.REFRESH_TOKEN_TTL_DAYS * 86400_000);
    await this.dbs.db.execute(sql`insert into session (id, user_id, refresh_token_hash, user_agent, ip, expires_at, scope_tenant_id, auth_method)
      values (${sessionId}, ${userId}, ${hashToken(refreshToken)}, ${meta.userAgent?.slice(0, 500) ?? null}, ${meta.ip ?? null}, ${expires.toISOString()},
        ${opts.tenantId ?? null}, ${opts.authMethod ?? 'password'})`);
    const accessToken = await this.keys.signAccessToken({ userId, sessionId });
    return { accessToken, refreshToken, expiresIn: this.config.ACCESS_TOKEN_TTL_SECONDS, sessionId };
  }

  /**
   * Rotates the refresh token. A token that was rotated away within REFRESH_GRACE_SECONDS is still accepted
   * (parallel tabs, retried requests) but yields only a new access token. Replaying an older rotated token
   * revokes the session: it indicates theft.
   */
  async refresh(refreshToken: string | undefined, meta: ClientMeta): Promise<SessionTokens | { accessToken: string; expiresIn: number; refreshToken?: undefined }> {
    if (!refreshToken) throw unauthorized('Missing refresh token');
    const h = hashToken(refreshToken);
    const result = await this.dbs.withGlobalTx(async (tx) => {
      const s = await row<{ id: string; user_id: string; refresh_token_hash: string; prev_refresh_token_hash: string | null; rotated_at: string | null; expires_at: string; revoked_at: string | null }>(
        tx,
        sql`select * from session where refresh_token_hash = ${h} or prev_refresh_token_hash = ${h} for update`,
      );
      if (!s || s.revoked_at || toDate(s.expires_at).getTime() < Date.now()) throw unauthorized('Invalid refresh token');

      if (s.refresh_token_hash === h) {
        const next = randomBytes(32).toString('base64url');
        await tx.execute(sql`update session set prev_refresh_token_hash = refresh_token_hash, refresh_token_hash = ${hashToken(next)}, rotated_at = now(),
          last_active_at = now(), ip = coalesce(${meta.ip ?? null}, ip), user_agent = coalesce(${meta.userAgent?.slice(0, 500) ?? null}, user_agent) where id = ${s.id}`);
        return { accessToken: await this.keys.signAccessToken({ userId: s.user_id, sessionId: s.id }), refreshToken: next, expiresIn: this.config.ACCESS_TOKEN_TTL_SECONDS };
      }
      // Presented the previous token.
      const withinGrace = s.rotated_at && Date.now() - toDate(s.rotated_at).getTime() <= this.config.REFRESH_GRACE_SECONDS * 1000;
      if (!withinGrace) {
        await tx.execute(sql`update session set revoked_at = now(), revoke_reason = 'refresh_reuse' where id = ${s.id}`);
        return REVOKED; // returned (not thrown) so the revocation commits
      }
      return { accessToken: await this.keys.signAccessToken({ userId: s.user_id, sessionId: s.id }), expiresIn: this.config.ACCESS_TOKEN_TTL_SECONDS };
    });
    if (result === REVOKED) throw unauthorized('Refresh token reuse detected; session revoked');
    return result;
  }

  async logout(refreshToken: string | undefined, sessionId?: string): Promise<void> {
    if (refreshToken) {
      await this.dbs.db.execute(sql`update session set revoked_at = now(), revoke_reason = 'logout'
        where revoked_at is null and (refresh_token_hash = ${hashToken(refreshToken)} or prev_refresh_token_hash = ${hashToken(refreshToken)})`);
    }
    if (sessionId) await this.dbs.db.execute(sql`update session set revoked_at = now(), revoke_reason = 'logout' where id = ${sessionId} and revoked_at is null`);
  }

  async me(userId: string) {
    const user = await row<UserRow & { locale_chosen?: boolean; email_verified_at: Date | null; avatar_url?: string | null; preferences?: Record<string, unknown> }>(this.dbs.db, sql`select * from "user" where id = ${userId}`);
    if (!user) throw new ProblemException(404, 'Not Found', 'User not found');
    const memberships = await this.dbs.withUserTx(userId, (tx) =>
      rows<{ member_id: string; status: string; tenant_id: string; slug: string; name: string; region: string; default_locale: string; default_currency: string; default_time_zone: string; tstatus: string; purge_after: Date | null }>(
        tx,
        sql`select m.id as member_id, m.status, t.id as tenant_id, t.slug, t.name, t.region, t.default_locale, t.default_currency, t.default_time_zone, t.status as tstatus, t.purge_after
            from tenant_member m join tenant t on t.id = m.tenant_id where m.user_id = ${userId} order by t.name`,
      ),
    );
    return {
      user: { id: user.id, email: user.email, name: user.name, locale: user.locale, localeChosen: user.locale_chosen ?? false, timeZone: user.time_zone, emailVerifiedAt: user.email_verified_at, avatarUrl: user.avatar_url ?? null, preferences: user.preferences ?? {} },
      memberships: memberships.map((m) => ({
        memberId: m.member_id,
        status: m.status,
        tenant: { id: m.tenant_id, slug: m.slug, name: m.name, region: m.region, defaultLocale: m.default_locale, defaultCurrency: m.default_currency, defaultTimeZone: m.default_time_zone, status: m.tstatus, purgeAfter: m.tstatus === 'deleted' ? m.purge_after : null },
      })),
    };
  }
}
