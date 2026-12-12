import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { APP_CONFIG, AppConfig } from '../config/config';
import { AuthService, type ClientMeta } from './auth.service';
import { AuthenticatedRoute, Principal, Throttle, ThrottleGuard } from './guards';
import type { AuthPrincipal } from './auth-strategy';

export const REFRESH_COOKIE = 'kasuwa_rt';

@ApiTags('auth')
@Controller('auth')
@UseGuards(ThrottleGuard)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private meta(req: Request): ClientMeta {
    return { userAgent: req.header('user-agent'), ip: req.ip };
  }

  private setCookie(res: Response, token: string): void {
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.COOKIE_SECURE ?? this.config.NODE_ENV === 'production',
      path: '/api/v1/auth',
      maxAge: this.config.REFRESH_TOKEN_TTL_DAYS * 86400_000,
    });
  }

  @Post('signup')
  @Throttle({ name: 'signup', capacity: 5, perMinute: 5 })
  @ApiOperation({ summary: 'Create a user (and their first tenant when one is given); returns an access token and sets the refresh cookie' })
  @ApiBody({ schema: { type: 'object', required: ['email', 'password', 'name', 'acceptTerms'], properties: { email: { type: 'string' }, password: { type: 'string' }, name: { type: 'string' }, tenant: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, slug: { type: 'string' } } } } } })
  async signup(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.signup(body, this.meta(req));
    this.setCookie(res, r.tokens.refreshToken);
    return { accessToken: r.tokens.accessToken, expiresIn: r.tokens.expiresIn, tenant: r.tenant ? { id: r.tenant.tenantId, slug: r.tenant.slug } : null };
  }

  @Post('login')
  @HttpCode(200)
  @Throttle({ name: 'login', capacity: 10, perMinute: 10 })
  @ApiBody({ schema: { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string' }, password: { type: 'string' } } } })
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.login(body, this.meta(req));
    if ('challenge' in r) {
      res.status(202);
      return { challenge: r.challenge };
    }
    this.setCookie(res, r.tokens.refreshToken);
    return { accessToken: r.tokens.accessToken, expiresIn: r.tokens.expiresIn };
  }

  @Post('refresh')
  @HttpCode(200)
  @Throttle({ name: 'refresh', capacity: 60, perMinute: 60 })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.refresh((req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE], this.meta(req));
    if (r.refreshToken) this.setCookie(res, r.refreshToken);
    return { accessToken: r.accessToken, expiresIn: r.expiresIn };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout((req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
  }

  @Get('me')
  @AuthenticatedRoute()
  @ApiOperation({ summary: 'Current user and their tenant memberships' })
  async me(@Principal() principal: AuthPrincipal) {
    return { data: await this.auth.me(principal.userId) };
  }
}
