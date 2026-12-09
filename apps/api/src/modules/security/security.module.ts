import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AccessController, PermissionSetsController, RolesController } from '../permissions/permissions.controller';
import { AccessService } from '../permissions/access.service';
import { PermissionSetsService } from '../permissions/permission-sets.service';
import { RlsSyncService } from '../permissions/rls/rls-sync.service';
import { RolesService } from '../permissions/roles.service';
import { PublicBrandingController, WorkspaceController } from '../workspace/workspace.controller';
import { WorkspaceService } from '../workspace/workspace.service';
import { ApiKeysService } from './api-keys.service';
import { ApprovedDomainsService } from './approved-domains.service';
import { AuthEventsService } from './auth-events.service';
import { SecurityAuthHooks } from './auth-hooks';
import { EmailChangeService } from './email-change.service';
import { FlagGuard } from './http';
import { ApiKeyAuthStrategy, LoginThrottleInterceptor, TenantPolicyInterceptor, TwoFactorLoginHook } from './integration';
import { LoginFlowsController } from './login-flows.controller';
import { ImpersonationService } from './impersonation.service';
import { InvitationsService } from './invitations.service';
import { LoginGuardService } from './login-guard.service';
import { MembersService } from './members.service';
import { PasskeysService } from './passkeys.service';
import { ChannelBackedSmsSender, LogSmsSender, Mailer, SmsSender, WORKSPACE_SMS, type WorkspaceSms } from './ports';
import { LogMailer } from './ports';
import { MAILER as S6_MAILER, type Mailer as S6Mailer } from '../messaging/mailer/mailer';
import { ApiKeysController, ImpersonationController, InvitationsController, LoginSecurityController, MembersController, MyProfileController, ProfileSecurityController, SecuritySettingsController, SsoAdminController } from './security.controller';
import { SessionsService } from './sessions.service';
import { SettingsService } from './settings.service';
import { SsoService } from './sso/sso.service';
import { TwoFactorService } from './two-factor.service';
import { UserProfileService } from './user-profile.service';

/**
 * Stream S1. Requires DbService (core). `Mailer` and `SmsSender` default to log drivers; override the providers
 * (S6 provides the real Mailer) when importing this module.
 */
@Module({
  controllers: [LoginFlowsController, SecuritySettingsController, InvitationsController, MembersController, MyProfileController, ProfileSecurityController, LoginSecurityController, ApiKeysController, ImpersonationController, SsoAdminController, RolesController, PermissionSetsController, AccessController, WorkspaceController, PublicBrandingController],
  providers: [
    FlagGuard, SettingsService, InvitationsService, ApprovedDomainsService, MembersService, TwoFactorService, PasskeysService, SessionsService, LoginGuardService,
    ApiKeysService, ImpersonationService, SsoService, RolesService, PermissionSetsService, AccessService, RlsSyncService, WorkspaceService, UserProfileService, EmailChangeService,
    ApiKeyAuthStrategy, TwoFactorLoginHook, AuthEventsService, SecurityAuthHooks,
    { provide: APP_INTERCEPTOR, useClass: LoginThrottleInterceptor },
    { provide: APP_INTERCEPTOR, useClass: TenantPolicyInterceptor },
    // S1's transactional email goes out through S6 (SMTP or log driver per MAIL_DRIVER).
    {
      provide: Mailer,
      inject: [{ token: S6_MAILER, optional: true }],
      useFactory: (s6?: S6Mailer): Mailer => (s6 ? { send: async (m) => { await s6.send({ to: m.to, subject: m.subject, text: m.text }); } } : new LogMailer()),
    },
    {
      provide: SmsSender,
      inject: [{ token: WORKSPACE_SMS, optional: true }],
      useFactory: (ws?: WorkspaceSms): SmsSender => (ws ? new ChannelBackedSmsSender(ws) : new LogSmsSender()),
    },
  ],
  exports: [SettingsService, LoginGuardService, TwoFactorService, PasskeysService, SessionsService, ApiKeysService, ImpersonationService, SsoService, ApprovedDomainsService, InvitationsService, PermissionSetsService, RlsSyncService, MembersService],
})
export class SecurityModule {}
