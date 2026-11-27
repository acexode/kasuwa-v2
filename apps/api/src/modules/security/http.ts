import { applyDecorators, CanActivate, ExecutionContext, Injectable, SetMetadata, UseGuards } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
import { JwtAuthGuard, TenantGuard } from '../../core/auth/guards';
import { tryGetRequestContext, RequestContext } from '../../core/request-context/request-context';
import { forbidden, unauthorized } from './errors';

const FLAG_KEY = 'kasuwa:required-flags';

/** Checks every flag listed by `@RequireFlags`. Runs after TenantGuard, which builds the RequestContext. */
@Injectable()
export class FlagGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext): boolean {
    const ctx = tryGetRequestContext();
    if (!ctx) throw unauthorized('Sign in required');
    const flags = this.reflector.getAllAndOverride<string[] | undefined>(FLAG_KEY, [context.getHandler(), context.getClass()]) ?? [];
    for (const f of flags) if (!ctx.permissionFlags.has(f)) throw forbidden(`Requires the ${f} permission`);
    return true;
  }
}

/**
 * Auth + tenant resolution + required permission flags. `@RequireFlags()` with no arguments means "any signed-in
 * member of the tenant".
 */
export const RequireFlags = (...flags: string[]): MethodDecorator & ClassDecorator =>
  applyDecorators(
    SetMetadata(FLAG_KEY, flags),
    UseGuards(JwtAuthGuard, TenantGuard, FlagGuard),
    ApiBearerAuth(),
    ApiHeader({ name: 'X-Kasuwa-Tenant', description: 'Tenant slug', required: true }),
  );

export function currentCtx(): RequestContext {
  const ctx = tryGetRequestContext();
  if (!ctx) throw unauthorized('Sign in required');
  return ctx;
}

export function clientIp(req: { ip?: string }): string | undefined {
  return req.ip;
}
