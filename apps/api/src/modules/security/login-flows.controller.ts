import { randomBytes } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import { AuthService } from '../../core/auth/auth.service';
import { REFRESH_COOKIE } from '../../core/auth/auth.controller';
import { JwtKeysService } from '../../core/auth/jwt-keys.service';
import { Throttle, ThrottleGuard } from '../../core/auth/guards';
import { APP_CONFIG, AppConfig } from '../../core/config/config';
import { DbService, row } from '../../core/db/db.service';
import { badRequest, unauthorized } from './errors';
import { sha256 } from './lib/tokens';
import { PasskeysService } from './passkeys.service';
import { SsoService } from './sso/sso.service';
import { TwoFactorService } from './two-factor.service';
import { UseGuards } from '@nestjs/common';

const MAX_CHALLENGE_ATTEMPTS = 5;
const SSO_COOKIE = 'kasuwa_sso';

/**
 * Public pre-session endpoints that complete a login started by the core auth service: second factor, passkeys, SSO.
 * Session creation always goes through `AuthService.createSession`, so refresh rotation and revocation are shared.
 */
@Controller('auth')
@UseGuards(ThrottleGuard)
export class LoginFlowsController {
  constructor(
    private readonly auth: AuthService,
    private readonly keys: JwtKeysService,
    private readonly dbs: DbService,
    private readonly twoFactor: TwoFactorService,
    private readonly passkeys: PasskeysService,
    private readonly sso: SsoService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private cookie(res: Response, name: string, value: string, maxAgeMs: number, path = '/api/v1/auth'): void {
    res.cookie(name, value, { httpOnly: true, sameSite: 'lax', secure: this.config.COOKIE_SECURE ?? this.config.NODE_ENV === 'production', path, maxAge: maxAgeMs });
  }

  private meta(req: Request) {
    return { userAgent: req.header('user-agent'), ip: req.ip };
  }

  /** Issues the session and records how it was authenticated. */
  private async finish(userId: string, method: 'password' | 'passkey' | 'sso', mfa: boolean, req: Request, res: Response) {
    const t = await this.auth.createSession(userId, this.meta(req));
    const claims = await this.keys.verifyAccessToken(t.accessToken);
    if (claims) {
      await this.dbs.withGlobalTx((tx) => tx.execute(sql`update session set auth_method = ${method}, mfa_verified_at = ${mfa ? new Date().toISOString() : null} where id = ${claims.sessionId}`));
    }
    // Same hooks as a password login (approved-domain auto-join, audit): this is where 2FA, passkey and SSO logins finish.
    const u = await this.dbs.withGlobalTx((tx) => tx.execute(sql`select email from "user" where id = ${userId}`));
    const email = (u.rows[0] as { email?: string } | undefined)?.email;
    if (email) await this.auth.runPostAuthHooks({ type: 'login', userId, email, sessionId: claims?.sessionId, meta: this.meta(req) });
    this.cookie(res, REFRESH_COOKIE, t.refreshToken, this.config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    return t;
  }

  private async challengeUser(token: string): Promise<{ id: string; userId: string; attempts: number }> {
    const c = await this.dbs.withGlobalTx((tx) =>
      row<{ id: string; user_id: string; attempts: number }>(tx, sql`select id, user_id, attempts from auth_challenge where kind = 'login_2fa' and challenge = ${sha256(token)} and consumed_at is null and expires_at > now()`),
    );
    if (!c || c.attempts >= MAX_CHALLENGE_ATTEMPTS) throw unauthorized('This sign-in has expired; start again');
    return { id: c.id, userId: c.user_id, attempts: c.attempts };
  }

  @Post('2fa/verify')
  @HttpCode(200)
  @Throttle({ name: '2fa', capacity: 10, perMinute: 10 })
  async verify2fa(@Body() b: { token: string; code: string; method?: 'totp' | 'sms' }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (typeof b?.token !== 'string' || typeof b?.code !== 'string') throw badRequest('token and code are required');
    const c = await this.challengeUser(b.token);
    const ok = b.method === 'sms' ? await this.twoFactor.verifySmsCode(c.userId, b.code) : await this.twoFactor.verifyLogin(c.userId, b.code);
    if (!ok) {
      await this.dbs.withGlobalTx((tx) => tx.execute(sql`update auth_challenge set attempts = attempts + 1 where id = ${c.id}`));
      throw unauthorized('That code is not valid');
    }
    const used = await this.dbs.withGlobalTx((tx) => row(tx, sql`update auth_challenge set consumed_at = now() where id = ${c.id} and consumed_at is null returning id`));
    if (!used) throw unauthorized('This sign-in has expired; start again');
    const t = await this.finish(c.userId, 'password', true, req, res);
    return { accessToken: t.accessToken, expiresIn: t.expiresIn };
  }

  @Post('2fa/sms')
  @HttpCode(204)
  @Throttle({ name: '2fa-sms', capacity: 3, perMinute: 3 })
  async sendSms(@Body() b: { token: string }) {
    const c = await this.challengeUser(b.token);
    await this.twoFactor.sendSmsCode(c.userId, 'login');
  }

  @Post('passkeys/options')
  @HttpCode(200)
  async passkeyOptions(@Body() b: { email?: string }) {
    let userId: string | undefined;
    if (b?.email) {
      // Unknown emails get the same discoverable-credential options, so this does not reveal accounts.
      userId = (await this.dbs.withGlobalTx((tx) => row<{ id: string }>(tx, sql`select id from "user" where lower(email) = ${b.email!.trim().toLowerCase()}`)))?.id;
    }
    return { data: await this.passkeys.authenticationOptions(userId) };
  }

  @Post('passkeys/login')
  @HttpCode(200)
  @Throttle({ name: 'passkey', capacity: 10, perMinute: 10 })
  async passkeyLogin(@Body() b: { challengeId: string; response: AuthenticationResponseJSON }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { userId } = await this.passkeys.authenticate(b.challengeId, b.response);
    // A passkey is possession plus user verification, so it satisfies the second factor.
    const t = await this.finish(userId, 'passkey', true, req, res);
    return { accessToken: t.accessToken, expiresIn: t.expiresIn };
  }

  // --- SSO ------------------------------------------------------------------------
  @Get('sso/:id/start')
  async ssoStart(@Param('id', new ParseUUIDPipe()) id: string, @Res() res: Response) {
    const state = randomBytes(24).toString('base64url');
    const r = await this.sso.startLogin(id, state);
    this.cookie(res, SSO_COOKIE, JSON.stringify({ state, ...(r.cookie ?? {}) }), 10 * 60_000);
    res.redirect(302, r.redirectUrl);
  }

  /** OIDC redirect back (GET). */
  @Get('sso/:id/callback')
  async ssoOidc(@Param('id', new ParseUUIDPipe()) id: string, @Query('state') state: string | undefined, @Req() req: Request, @Res() res: Response) {
    const saved = this.readSso(req);
    if (!saved || !state || saved.state !== state || !saved.verifier || !saved.nonce) throw unauthorized('SSO session expired; start again');
    const url = new URL(`${req.protocol}://${req.get('host')}${req.originalUrl}`);
    const profile = await this.sso.completeOidc(id, url, { verifier: saved.verifier, nonce: saved.nonce, state: saved.state });
    await this.complete(id, profile, req, res);
  }

  /** SAML assertion consumer (POST). */
  @Post('sso/:id/callback')
  async ssoSaml(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: Record<string, string>, @Req() req: Request, @Res() res: Response) {
    const saved = this.readSso(req);
    if (!saved || (body.RelayState && body.RelayState !== saved.state)) throw unauthorized('SSO session expired; start again');
    const profile = await this.sso.completeSaml(id, body);
    await this.complete(id, profile, req, res);
  }

  private readSso(req: Request): { state: string; verifier?: string; nonce?: string } | null {
    try {
      const raw = (req.cookies as Record<string, string> | undefined)?.[SSO_COOKIE];
      return raw ? (JSON.parse(raw) as { state: string; verifier?: string; nonce?: string }) : null;
    } catch {
      return null;
    }
  }

  private async complete(providerId: string, profile: { email: string; name?: string }, req: Request, res: Response) {
    const p = await this.sso.provision(providerId, profile);
    await this.finish(p.userId, 'sso', true, req, res);
    res.clearCookie(SSO_COOKIE, { path: '/api/v1/auth' });
    const slug = await this.dbs.withGlobalTx((tx) => row<{ slug: string }>(tx, sql`select slug from tenant where id = ${p.tenantId}`));
    // The web app picks the session up through the refresh cookie.
    res.redirect(302, `${process.env.WEB_URL ?? 'http://localhost:3100'}/${slug?.slug ?? ''}`);
  }
}
