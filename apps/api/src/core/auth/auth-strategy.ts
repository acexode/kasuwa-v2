import { Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '../request-context/request-context';

/** Who a request authenticated as, before a tenant is chosen. */
export type AuthPrincipal = {
  actor: Actor;
  /** Global user id (user principals). Machine principals use the nil uuid. */
  userId: string;
  sessionId?: string;
  /**
   * Machine principals (API keys, apps) are bound to one tenant and carry their own roles; `TenantGuard`
   * then skips the member lookup. User principals leave these unset.
   */
  tenantId?: string;
  roleIds?: string[];
  programmeIds?: string[] | '*';
};

/** S1 plugs API keys, OAuth bearer tokens, impersonation, etc. in here via `AuthStrategyRegistry.register`. */
export type AuthStrategy = {
  readonly name: string;
  /** Return a principal, or null to let the next strategy try. Throw `unauthorized()` to reject outright. */
  authenticate(req: Request): Promise<AuthPrincipal | null>;
};

/** Extra step after a correct password (2FA, SSO enforcement, ...). Return a challenge to withhold the session. */
export type LoginHook = {
  readonly name: string;
  beforeSession(user: { id: string; email: string }): Promise<{ type: string; token: string; methods?: { code: boolean; sms: boolean } } | null>;
};

@Injectable()
export class AuthStrategyRegistry {
  private readonly log = new Logger(AuthStrategyRegistry.name);
  private readonly strategies: AuthStrategy[] = [];
  private readonly hooks: LoginHook[] = [];

  register(strategy: AuthStrategy, opts: { first?: boolean } = {}): void {
    if (this.strategies.some((s) => s.name === strategy.name)) throw new Error(`Auth strategy "${strategy.name}" already registered`);
    if (opts.first) this.strategies.unshift(strategy);
    else this.strategies.push(strategy);
  }

  registerLoginHook(hook: LoginHook): void {
    this.hooks.push(hook);
  }

  get loginHooks(): readonly LoginHook[] {
    return this.hooks;
  }

  async authenticate(req: Request): Promise<AuthPrincipal | null> {
    for (const s of this.strategies) {
      const p = await s.authenticate(req);
      if (p) {
        this.log.debug(`authenticated via ${s.name}`);
        return p;
      }
    }
    return null;
  }
}
