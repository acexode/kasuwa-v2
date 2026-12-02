import { randomBytes } from 'node:crypto';
import { CallHandler, ExecutionContext, Injectable, NestInterceptor, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Request } from 'express';
import { catchError, from, mergeMap, tap, throwError } from 'rxjs';
import { AuthStrategy, AuthStrategyRegistry, AuthPrincipal, LoginHook } from '../../core/auth/auth-strategy';
import type { KasuwaRequest } from '../../core/auth/guards';
import { DbService, row } from '../../core/db/db.service';
import { ProblemException, unauthorized } from '../../core/http/problem';
import { REFRESH_COOKIE } from '../../core/auth/auth.controller';
import { NIL_UUID } from '../../core/request-context/request-context';
import { ApiKeysService } from './api-keys.service';
import { AuthEventsService } from './auth-events.service';
import { isIpAllowed } from './lib/ip-allowlist';
import { LoginGuardService } from './login-guard.service';
import { checkSessionPolicy } from './sessions.service';
import { SecuritySettings, SettingsService } from './settings.service';
import { SsoService } from './sso/sso.service';
import { TwoFactorService } from './two-factor.service';
import { sha256 } from './lib/tokens';
import { Cached, POLICY_TTL_MS as TTL_MS, passwordChangedCache, settingsCache } from './lib/policy-cache';
import { isPasswordExpired } from './lib/password-policy';

/** `Authorization: Bearer ksw_...` authenticates as an API key bound to its tenant and role. */
@Injectable()
export class ApiKeyAuthStrategy implements AuthStrategy, OnModuleInit {
  readonly name = 'api-key';
  constructor(
    private readonly registry: AuthStrategyRegistry,
    private readonly keys: ApiKeysService,
  ) {}

  onModuleInit(): void {
    // First, so key tokens are never handed to the JWT verifier.
    this.registry.register(this, { first: true });
  }

  async authenticate(req: Request): Promise<AuthPrincipal | null> {
    const h = req.header('authorization');
    const token = h?.startsWith('Bearer ksw_') ? h.slice(7).trim() : undefined;
    if (!token) return null;
    const ctx = await this.keys.authenticate(token);
    if (!ctx) throw unauthorized('Invalid API key');
    return { actor: ctx.actor, userId: NIL_UUID, tenantId: ctx.tenantId, roleIds: ctx.roleIds, programmeIds: ctx.programmeIds };
  }
}

export const LOGIN_CHALLENGE_TTL_MINUTES = 5;

/** After a correct password, users with a second factor must complete it before a session exists. */
@Injectable()
export class TwoFactorLoginHook implements LoginHook, OnModuleInit {
  readonly name = 'two-factor';
  constructor(
    private readonly registry: AuthStrategyRegistry,
    private readonly twoFactor: TwoFactorService,
    private readonly dbs: DbService,
  ) {}

  onModuleInit(): void {
    this.registry.registerLoginHook(this);
  }

  async beforeSession(user: { id: string; email: string }): Promise<{ type: string; token: string; methods: { code: boolean; sms: boolean } } | null> {
    const status = await this.twoFactor.status(user.id);
    if (!status.enrolled) return null;
    const token = randomBytes(32).toString('base64url');
    await this.dbs.withGlobalTx((tx) =>
      tx.execute(sql`insert into auth_challenge (user_id, kind, challenge, expires_at) values (${user.id}, 'login_2fa', ${sha256(token)}, now() + make_interval(mins => ${LOGIN_CHALLENGE_TTL_MINUTES}))`),
    );
    return { type: '2fa', token, methods: { code: status.totpEnabled, sms: status.smsEnabled } };
  }
}

/**
 * Wraps `POST /auth/login` with progressive delay, lockout and failed-login logging. Done as an interceptor so the
 * core auth service stays unaware of it.
 */
@Injectable()
export class LoginThrottleInterceptor implements NestInterceptor {
  constructor(private readonly guard: LoginGuardService, private readonly events: AuthEventsService) {}

  async intercept(context: ExecutionContext, next: CallHandler) {
    const req = context.switchToHttp().getRequest<Request>();
    if (req.method === 'POST' && /\/auth\/logout$/.test(req.path)) {
      // Resolve the user before the handler revokes the session; emit once the logout went through.
      const token = (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE];
      const userId = token ? await this.events.userIdByRefreshToken(token).catch(() => null) : null;
      return next.handle().pipe(tap({ complete: () => void this.events.tryEmit(userId, 'auth.logout', { ip: req.ip, userAgent: req.header('user-agent') }) }));
    }
    if (req.method !== 'POST' || !/\/auth\/login$/.test(req.path)) return next.handle();
    const email = typeof (req.body as { email?: unknown } | undefined)?.email === 'string' ? (req.body as { email: string }).email : '';
    if (!email) return next.handle();
    const delay = await this.guard.assertCanAttempt(email).catch((e: unknown) => {
      throw e instanceof ProblemException ? e : new ProblemException(429, 'Too Many Requests', 'Too many failed attempts. Try again in 15 minutes.', undefined, 'locked');
    });
    if (delay > 0) await new Promise((r) => setTimeout(r, Math.min(delay, 5000)));
    const meta = { ip: req.ip, userAgent: req.header('user-agent') };
    return next.handle().pipe(
      // `auth.login` itself is emitted by the post-auth hook (`SecurityAuthHooks`), which also covers 2FA, passkey and SSO logins.
      tap({ next: () => void this.guard.onSuccess(email, meta).catch(() => undefined) }),
      // Awaited, so the next attempt always sees this failure (no race around the 10th one).
      catchError((e: unknown) => {
        const status = (e as { getStatus?: () => number }).getStatus?.();
        if (status !== 401) return throwError(() => e);
        return from(this.guard.onFailure(email, meta).catch(() => undefined)).pipe(
          mergeMap(() => from(this.events.userIdByEmail(email).then((id) => this.events.tryEmit(id, 'auth.login_failed', { ...meta, reason: 'bad_credentials' })).catch(() => undefined))),
          mergeMap(() => throwError(() => e)),
        );
      }),
    );
  }
}


type SessionInfo = { auth_method: string; created_at: string; last_active_at: string; impersonator_user_id: string | null; impersonation_expires_at: string | null };

/**
 * Per-request tenant policy, applied after TenantGuard has built the context: IP allowlist (with break-glass bypass),
 * session idle/absolute lifetime, impersonation expiry, "SSO required" and "2FA required". Machine principals only
 * get the IP check. Short caches keep this to ~one query per 15s per tenant/session.
 */
@Injectable()
export class TenantPolicyInterceptor implements NestInterceptor {
  private readonly settingsCache = settingsCache as Map<string, Cached<SecuritySettings>>;
  private readonly sessionCache = new Map<string, Cached<SessionInfo | null>>();
  private readonly enrolCache = new Map<string, Cached<boolean>>();

  constructor(
    private readonly settings: SettingsService,
    private readonly dbs: DbService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler) {
    const req = context.switchToHttp().getRequest<KasuwaRequest>();
    const ctx = req.kasuwaCtx;
    if (!ctx) return next.handle();
    const s = await this.cached(this.settingsCache, ctx.tenantId, () => this.settings.get(ctx));

    if (s.ipAllowlist.length > 0 && !(ctx.memberId && s.ipBypassMemberIds.includes(ctx.memberId)) && !isIpAllowed(s.ipAllowlist, req.ip)) {
      throw new ProblemException(403, 'Forbidden', 'Your network is not allowed to access this workspace', undefined, 'ip-not-allowed');
    }
    const principal = req.principal;
    if (!principal?.sessionId || ctx.actor.type !== 'user') return next.handle();

    const sess = await this.cached(this.sessionCache, principal.sessionId, () =>
      row<SessionInfo>(this.dbs.db, sql`select auth_method, created_at, last_active_at, impersonator_user_id, impersonation_expires_at from session where id = ${principal.sessionId!} and revoked_at is null`).then((r) => r ?? null),
    );
    if (!sess) throw unauthorized('Session ended');
    if (sess.impersonation_expires_at && new Date(sess.impersonation_expires_at) < new Date()) {
      await this.dbs.withGlobalTx((tx) => tx.execute(sql`update session set revoked_at = now(), revoke_reason = 'impersonation_expired' where id = ${principal.sessionId!}`));
      this.sessionCache.delete(principal.sessionId);
      throw unauthorized('Impersonation session expired');
    }
    const verdict = checkSessionPolicy({ createdAt: new Date(sess.created_at), lastActiveAt: new Date(sess.last_active_at) }, { idleMinutes: s.sessionIdleTimeoutMinutes, absoluteHours: s.sessionAbsoluteLifetimeHours });
    if (!verdict.ok) {
      await this.dbs.withGlobalTx((tx) => tx.execute(sql`update session set revoked_at = now(), revoke_reason = ${verdict.reason} where id = ${principal.sessionId!}`));
      this.sessionCache.delete(principal.sessionId);
      throw unauthorized('Your session has expired; please sign in again');
    }
    if (s.ssoRequired && sess.auth_method === 'password' && !SsoService.passwordLoginAllowed(true, ctx.permissionFlags)) {
      throw new ProblemException(403, 'Forbidden', 'This workspace requires single sign-on', undefined, 'sso-required');
    }
    // An expired password locks everything but the profile and sign-in routes, so the user can set a new one.
    if (s.passwordPolicy.expiryDays && sess.auth_method === 'password' && !/\/(me|auth)(\/|$)/.test(req.path)) {
      const changed = await this.cached(passwordChangedCache, ctx.userId, async () => (await row<{ at: string }>(this.dbs.db, sql`select password_changed_at as at from "user" where id = ${ctx.userId}`))?.at ?? null);
      if (changed && isPasswordExpired(s.passwordPolicy, new Date(changed))) throw new ProblemException(403, 'Forbidden', 'Your password has expired; choose a new one to continue', undefined, 'password-expired');
    }
    if (s.require2fa && !/\/me\/security|\/auth\//.test(req.path)) {
      const enrolled = await this.cached(this.enrolCache, ctx.userId, async () => (await this.twoFactor.status(ctx.userId)).enrolled);
      if (!enrolled && sess.auth_method !== 'sso') throw new ProblemException(403, 'Forbidden', 'Set up two-factor authentication to continue', undefined, 'two-factor-required');
    }
    if (sess.impersonator_user_id) {
      const res = context.switchToHttp().getResponse<{ setHeader(k: string, v: string): void }>();
      res.setHeader('X-Kasuwa-Impersonating', 'true');
    }
    return next.handle();
  }

  private async cached<T>(cache: Map<string, Cached<T>>, key: string, load: () => Promise<T>): Promise<T> {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    const value = await load();
    cache.set(key, { at: Date.now(), value });
    if (cache.size > 5000) cache.clear();
    return value;
  }
}
