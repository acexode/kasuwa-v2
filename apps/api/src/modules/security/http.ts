import { CanActivate, ExecutionContext, Injectable, SetMetadata, UseGuards, applyDecorators } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { tryGetRequestContext, RequestContext } from '../../core/request-context/request-context';
import { forbidden, unauthorized } from './errors';

const FLAG_KEY = 'kasuwa:required-flags';

/**
 * Requires every listed permission flag. Relies on the core TenantGuard having populated the RequestContext;
 * with no context the request is rejected, so a route can never be reachable unauthenticated by mistake.
 */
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

/** `@RequireFlags()` with no arguments means "any signed-in member". */
export const RequireFlags = (...flags: string[]): MethodDecorator & ClassDecorator => applyDecorators(SetMetadata(FLAG_KEY, flags), UseGuards(FlagGuard));

export function currentCtx(): RequestContext {
  const ctx = tryGetRequestContext();
  if (!ctx) throw unauthorized('Sign in required');
  return ctx;
}

/** Client IP as resolved by the platform (trust-proxy aware). */
export function clientIp(req: { ip?: string }): string | undefined {
  return req.ip;
}
