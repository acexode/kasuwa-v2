import { Injectable, OnModuleInit } from '@nestjs/common';
import { AuthService, type PostAuthEvent } from '../../core/auth/auth.service';
import { ApprovedDomainsService } from './approved-domains.service';
import { AuthEventsService } from './auth-events.service';

/**
 * S1's hooks on core's post-auth list (run after a signup or a completed login, whichever flow finished it):
 *  - join the user to the workspace that approved their email domain, and
 *  - write `auth.login` to the audit log.
 */
@Injectable()
export class SecurityAuthHooks implements OnModuleInit {
  constructor(
    private readonly auth: AuthService,
    private readonly domains: ApprovedDomainsService,
    private readonly events: AuthEventsService,
  ) {}

  onModuleInit(): void {
    this.auth.registerPostAuthHook({
      name: 's1-approved-domains',
      run: async (e: PostAuthEvent) => {
        // `autoJoin` only joins verified emails and users who belong to no workspace yet.
        await this.domains.autoJoin(e.userId, e.email);
      },
    });
    this.auth.registerPostAuthHook({
      name: 's1-audit-login',
      run: async (e: PostAuthEvent) => {
        if (e.type !== 'login') return;
        await this.events.tryEmit(e.userId, 'auth.login', { ip: e.meta.ip, userAgent: e.meta.userAgent, sessionId: e.sessionId ?? null });
      },
    });
  }
}
