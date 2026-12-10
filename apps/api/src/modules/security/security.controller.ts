import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { AuthenticatedRoute, Throttle, ThrottleGuard } from '../../core/auth/guards';
import { PermissionFlag } from '@kasuwa/shared';
import { AuditService } from '../audit/audit.service';
import { ApiKeysService } from './api-keys.service';
import { ApprovedDomainsService } from './approved-domains.service';
import { badRequest } from './errors';
import { clientIp, currentCtx, RequireFlags } from './http';
import { ImpersonationService } from './impersonation.service';
import { InvitationsService } from './invitations.service';
import { EmailChangeService } from './email-change.service';
import { LoginGuardService } from './login-guard.service';
import { MembersService } from './members.service';
import { PasskeysService } from './passkeys.service';
import { SessionsService } from './sessions.service';
import { SettingsService } from './settings.service';
import { SsoService } from './sso/sso.service';
import { TwoFactorService } from './two-factor.service';
import { UserProfileService } from './user-profile.service';

const F = PermissionFlag;
const uuid = () => new ParseUUIDPipe();
/** `principal` is set by the core JwtAuthGuard. */
type AuthedReq = { ip?: string; principal?: { userId: string; sessionId?: string }; headers: Record<string, string | string[] | undefined> };
const data = <T>(d: T) => ({ data: d });

@Controller('security')
export class SecuritySettingsController {
  constructor(private readonly settings: SettingsService, private readonly loginGuard: LoginGuardService, private readonly audit: AuditService) {}

  @Get('settings') @RequireFlags(F.SECURITY)
  async get() { return data(await this.settings.get(currentCtx())); }

  @Patch('settings') @RequireFlags(F.SECURITY)
  async update(@Body() body: unknown, @Req() req: AuthedReq) { return data(await this.settings.update(currentCtx(), body, clientIp(req))); }

  @Get('login-attempts') @RequireFlags(F.SECURITY)
  async locked(@Query('locked') locked?: string) { return data(locked === 'true' ? await this.loginGuard.listLocked(currentCtx()) : []); }

  @Post('login-attempts/unlock') @RequireFlags(F.SECURITY) @HttpCode(204)
  async unlock(@Body() b: { email: string }) {
    await this.loginGuard.unlock(b.email);
    await this.audit.log(currentCtx(), 'auth.sign_in_unlocked', { object: 'user', payload: { email: String(b.email).trim().toLowerCase() } });
  }
}

@Controller()
export class InvitationsController {
  constructor(
    private readonly inv: InvitationsService,
    private readonly domains: ApprovedDomainsService,
  ) {}

  @Get('invitations') @RequireFlags(F.WORKSPACE_MEMBERS)
  async list() { return data(await this.inv.list(currentCtx())); }

  @Post('invitations') @RequireFlags(F.WORKSPACE_MEMBERS)
  async create(@Body() b: { email: string; roleId: string }) { return data(await this.inv.create(currentCtx(), b)); }

  @Post('invitations/:id/resend') @RequireFlags(F.WORKSPACE_MEMBERS)
  async resend(@Param('id', uuid()) id: string) { return data(await this.inv.resend(currentCtx(), id)); }

  @Delete('invitations/:id') @RequireFlags(F.WORKSPACE_MEMBERS) @HttpCode(204)
  async revoke(@Param('id', uuid()) id: string) { await this.inv.revoke(currentCtx(), id); }

  @Put('invitations/public-link') @RequireFlags(F.WORKSPACE_MEMBERS)
  async publicLink(@Body() b: { enabled: boolean; roleId?: string }) { return data(await this.inv.setPublicLink(currentCtx(), !!b.enabled, b.roleId)); }

  @Post('invitations/accept') @AuthenticatedRoute() @HttpCode(200)
  async accept(@Body() b: { token: string }, @Req() req: AuthedReq) {
    return data(await this.inv.accept(b.token, req.principal!.userId));
  }

  @Post('invitations/accept-public') @AuthenticatedRoute() @HttpCode(200)
  async acceptPublic(@Body() b: { token: string }, @Req() req: AuthedReq) {
    return data(await this.inv.acceptPublic(b.token, req.principal!.userId));
  }

  @Get('approved-domains') @RequireFlags(F.SECURITY)
  async listDomains() { return data(await this.domains.list(currentCtx())); }

  @Post('approved-domains') @RequireFlags(F.SECURITY)
  async addDomain(@Body() b: { domain: string; defaultRoleId: string }) { return data(await this.domains.add(currentCtx(), b)); }

  @Post('approved-domains/:id/verify') @RequireFlags(F.SECURITY) @HttpCode(204)
  async verifyDomain(@Param('id', uuid()) id: string, @Body() b: { token: string }) { await this.domains.verify(currentCtx(), id, b.token); }

  @Delete('approved-domains/:id') @RequireFlags(F.SECURITY) @HttpCode(204)
  async removeDomain(@Param('id', uuid()) id: string) { await this.domains.remove(currentCtx(), id); }
}

@Controller()
export class MembersController {
  constructor(private readonly members: MembersService, private readonly twoFactor: TwoFactorService) {}

  /** Admin list (roles, status, attributes). The name-resolving picker lookup is `GET /members/directory`. */
  @Get('members/admin') @RequireFlags(F.WORKSPACE_MEMBERS)
  async list() { return data(await this.members.list(currentCtx())); }

  @Patch('members/:id/role') @RequireFlags(F.WORKSPACE_MEMBERS) @HttpCode(204)
  async role(@Param('id', uuid()) id: string, @Body() b: { roleId: string }) { await this.members.setRole(currentCtx(), id, b.roleId); }

  @Patch('members/:id/attributes') @RequireFlags(F.WORKSPACE_MEMBERS) @HttpCode(204)
  async attrs(@Param('id', uuid()) id: string, @Body() b: Record<string, string | number | boolean>) { await this.members.setAttributes(currentCtx(), id, b); }

  @Post('members/:id/deactivate') @RequireFlags(F.WORKSPACE_MEMBERS) @HttpCode(204)
  async deactivate(@Param('id', uuid()) id: string) { await this.members.deactivate(currentCtx(), id); }

  @Post('members/:id/reactivate') @RequireFlags(F.WORKSPACE_MEMBERS) @HttpCode(204)
  async reactivate(@Param('id', uuid()) id: string) { await this.members.reactivate(currentCtx(), id); }

  @Delete('members/:id') @RequireFlags(F.WORKSPACE_MEMBERS) @HttpCode(204)
  async remove(@Param('id', uuid()) id: string) { await this.members.remove(currentCtx(), id); }

  @Post('members/:id/reset-2fa') @RequireFlags(F.SECURITY) @HttpCode(204)
  async reset2fa(@Param('id', uuid()) id: string) { await this.twoFactor.adminReset(currentCtx(), id); }

  @Get('programmes/:id/members') @RequireFlags(F.WORKSPACE_MEMBERS)
  async programmeMembers(@Param('id', uuid()) id: string) { return data(await this.members.listProgrammeMembers(currentCtx(), id)); }

  @Put('programmes/:id/members/:userId') @RequireFlags(F.WORKSPACE_MEMBERS) @HttpCode(204)
  async setProgrammeMember(@Param('id', uuid()) id: string, @Param('userId', uuid()) userId: string, @Body() b: { skills?: string[] }) { await this.members.setProgrammeMembership(currentCtx(), id, userId, b.skills ?? []); }

  @Delete('programmes/:id/members/:userId') @RequireFlags(F.WORKSPACE_MEMBERS) @HttpCode(204)
  async removeProgrammeMember(@Param('id', uuid()) id: string, @Param('userId', uuid()) userId: string) { await this.members.removeFromProgramme(currentCtx(), id, userId); }

  @Get('teams') @RequireFlags()
  async teams() { return data(await this.members.listTeams(currentCtx())); }

  @Post('teams') @RequireFlags(F.WORKSPACE_MEMBERS)
  async createTeam(@Body() b: { name: string; programmeId?: string | null }) { return data(await this.members.createTeam(currentCtx(), b)); }

  @Patch('teams/:id') @RequireFlags(F.WORKSPACE_MEMBERS) @HttpCode(204)
  async updateTeam(@Param('id', uuid()) id: string, @Body() b: { name?: string; programmeId?: string | null }) { await this.members.updateTeam(currentCtx(), id, b); }

  @Delete('teams/:id') @RequireFlags(F.WORKSPACE_MEMBERS) @HttpCode(204)
  async deleteTeam(@Param('id', uuid()) id: string) { await this.members.deleteTeam(currentCtx(), id); }

  @Get('teams/:id/members') @RequireFlags()
  async teamMembers(@Param('id', uuid()) id: string) { return data(await this.members.listTeamMembers(currentCtx(), id)); }

  @Put('teams/:id/members/:userId') @RequireFlags(F.WORKSPACE_MEMBERS) @HttpCode(204)
  async setTeamMember(@Param('id', uuid()) id: string, @Param('userId', uuid()) userId: string, @Body() b: { role?: 'member' | 'lead' }) { await this.members.setTeamMember(currentCtx(), id, userId, b.role); }

  @Delete('teams/:id/members/:userId') @RequireFlags(F.WORKSPACE_MEMBERS) @HttpCode(204)
  async removeTeamMember(@Param('id', uuid()) id: string, @Param('userId', uuid()) userId: string) { await this.members.removeTeamMember(currentCtx(), id, userId); }
}

/** The signed-in user's own profile, experience preferences and password (W5-C). */
@Controller('me')
export class MyProfileController {
  constructor(private readonly profile: UserProfileService, private readonly emailChange: EmailChangeService) {}

  @Get('email-change') @RequireFlags()
  async pendingEmailChange() { return data(await this.emailChange.pending(currentCtx())); }

  @Post('email-change') @RequireFlags() @HttpCode(202)
  async requestEmailChange(@Body() b: unknown, @Req() req: AuthedReq) { return data(await this.emailChange.request(currentCtx(), b, clientIp(req))); }

  @Delete('email-change') @RequireFlags() @HttpCode(204)
  async cancelEmailChange() { await this.emailChange.cancel(currentCtx()); }

  @Get('profile') @RequireFlags()
  async get() { return data(await this.profile.get(currentCtx())); }

  @Patch('profile') @RequireFlags()
  async update(@Body() b: unknown) { return data(await this.profile.update(currentCtx(), b)); }

  @Post('password') @RequireFlags()
  async password(@Body() b: unknown, @Req() req: AuthedReq) { return data(await this.profile.changePassword(currentCtx(), req.principal?.sessionId, b)); }
}

/** The signed-in user's own security: 2FA, passkeys, SMS, sessions. */
@Controller('me/security')
export class ProfileSecurityController {
  constructor(
    private readonly twoFactor: TwoFactorService,
    private readonly passkeys: PasskeysService,
    private readonly sessions: SessionsService,
    private readonly loginGuard: LoginGuardService,
    private readonly profile: UserProfileService,
  ) {}

  /** The last few sign-in attempts on the signed-in user's own email (successes and failures). */
  @Get('activity') @RequireFlags()
  async activity() {
    const me = await this.profile.get(currentCtx());
    return data(await this.loginGuard.recentAttempts(me.email, 8));
  }

  @Get('2fa') @RequireFlags()
  async status() { return data(await this.twoFactor.status(currentCtx().userId)); }

  @Post('2fa/setup') @RequireFlags()
  async setup() { return data(await this.twoFactor.beginSetup(currentCtx().userId)); }

  @Post('2fa/confirm') @RequireFlags()
  async confirm(@Body() b: { code: string }) { return data(await this.twoFactor.confirmSetup(currentCtx().userId, b.code)); }

  @Post('2fa/backup-codes') @RequireFlags()
  async backup(@Body() b: { code: string }) { return data({ backupCodes: await this.twoFactor.regenerateBackupCodes(currentCtx().userId, b.code) }); }

  @Post('2fa/disable') @RequireFlags() @HttpCode(204)
  async disable(@Body() b: { code: string }) { await this.twoFactor.disable(currentCtx().userId, b.code); }

  @Put('sms/phone') @RequireFlags() @HttpCode(204)
  async phone(@Body() b: { phone: string }) { await this.twoFactor.setPhone(currentCtx().userId, b.phone); }

  /** Sends the code that proves the saved phone number belongs to the user. */
  @Post('sms/send') @RequireFlags() @HttpCode(204)
  async smsSend() { await this.twoFactor.sendSmsCode(currentCtx().userId, 'verify'); }

  @Post('sms/enable') @RequireFlags() @HttpCode(204)
  async smsEnable(@Body() b: { code: string }) { await this.twoFactor.enableSms(currentCtx().userId, b.code); }

  @Post('sms/disable') @RequireFlags() @HttpCode(204)
  async smsDisable(@Body() b: { code: string }) { await this.twoFactor.disableSms(currentCtx().userId, b.code); }

  @Get('passkeys') @RequireFlags()
  async listPasskeys() { return data(await this.twoFactor.listPasskeys(currentCtx().userId)); }

  @Post('passkeys/options') @RequireFlags()
  async passkeyOptions() { return data(await this.passkeys.registrationOptions(currentCtx().userId)); }

  @Post('passkeys') @RequireFlags()
  async registerPasskey(@Body() b: { response: RegistrationResponseJSON; name?: string }) { return data(await this.passkeys.register(currentCtx().userId, b.response, b.name)); }

  @Patch('passkeys/:id') @RequireFlags() @HttpCode(204)
  async renamePasskey(@Param('id', uuid()) id: string, @Body() b: { name: string }) { await this.passkeys.rename(currentCtx().userId, id, b.name); }

  @Delete('passkeys/:id') @RequireFlags() @HttpCode(204)
  async removePasskey(@Param('id', uuid()) id: string) { await this.passkeys.remove(currentCtx().userId, id); }

  @Get('sessions') @RequireFlags()
  async listSessions(@Req() req: AuthedReq) { return data(await this.sessions.listMine(currentCtx().userId, req.principal?.sessionId)); }

  @Delete('sessions/:id') @RequireFlags() @HttpCode(204)
  async revokeSession(@Param('id', uuid()) id: string) { await this.sessions.revoke(currentCtx().userId, id); }

  @Post('sessions/revoke-others') @RequireFlags()
  async revokeOthers(@Req() req: AuthedReq) {
    const sid = req.principal?.sessionId;
    if (!sid) throw badRequest('No current session');
    return data({ revoked: await this.sessions.revokeOthers(currentCtx().userId, sid) });
  }
}

/** Public: which identity provider handles an email's domain (login page). */
@Controller('auth')
@UseGuards(ThrottleGuard)
export class LoginSecurityController {
  constructor(private readonly sso: SsoService, private readonly emailChange: EmailChangeService) {}

  /** Public: the single-use link sent to the new address lands here (from the web confirm page). */
  @Post('email-change/confirm') @Throttle({ name: 'email-change-confirm', capacity: 10, perMinute: 10 }) @HttpCode(200)
  async confirmEmailChange(@Body() b: unknown) { return data(await this.emailChange.confirm(b)); }

  @Get('sso/discover')
  async discover(@Query('email') email = '') { return data(await this.sso.discover(email)); }
}

@Controller('api-keys')
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}

  @Get() @RequireFlags(F.API_KEYS_AND_WEBHOOKS)
  async list() { return data(await this.keys.list(currentCtx())); }

  @Post() @RequireFlags(F.API_KEYS_AND_WEBHOOKS)
  async create(@Body() b: { name: string; roleId: string; expiresAt?: string | null }) { return data(await this.keys.create(currentCtx(), b)); }

  @Patch(':id/role') @RequireFlags(F.API_KEYS_AND_WEBHOOKS) @HttpCode(204)
  async role(@Param('id', uuid()) id: string, @Body() b: { roleId: string }) { await this.keys.setRole(currentCtx(), id, b.roleId); }

  @Delete(':id') @RequireFlags(F.API_KEYS_AND_WEBHOOKS) @HttpCode(204)
  async revoke(@Param('id', uuid()) id: string) { await this.keys.revoke(currentCtx(), id); }
}

@Controller('impersonation')
export class ImpersonationController {
  constructor(private readonly imp: ImpersonationService) {}

  @Get() @RequireFlags(F.SECURITY)
  async list() { return data(await this.imp.list(currentCtx())); }

  @Post() @RequireFlags(F.IMPERSONATE)
  async start(@Body() b: { targetMemberId: string; reason: string; minutes?: number }, @Req() req: AuthedReq & { header(n: string): string | undefined }) {
    return data(await this.imp.startSession(currentCtx(), b, { ip: req.ip, userAgent: req.header('user-agent') }));
  }

  @Delete(':id') @RequireFlags() @HttpCode(204)
  async end(@Param('id', uuid()) id: string) { await this.imp.end(currentCtx(), id); }
}

@Controller('sso/providers')
export class SsoAdminController {
  constructor(private readonly sso: SsoService) {}

  @Get() @RequireFlags(F.SECURITY)
  async list() { return data(await this.sso.list(currentCtx())); }

  @Post() @RequireFlags(F.SECURITY)
  async create(@Body() b: unknown) { return data(await this.sso.create(currentCtx(), b)); }

  @Post('import-saml-metadata') @RequireFlags(F.SECURITY)
  importMetadata(@Body() b: { metadataXml: string }) { return data(this.sso.importSamlMetadata(b.metadataXml ?? '')); }

  @Patch(':id') @RequireFlags(F.SECURITY) @HttpCode(204)
  async toggle(@Param('id', uuid()) id: string, @Body() b: { enabled: boolean }) { await this.sso.setEnabled(currentCtx(), id, !!b.enabled); }

  @Delete(':id') @RequireFlags(F.SECURITY) @HttpCode(204)
  async remove(@Param('id', uuid()) id: string) { await this.sso.remove(currentCtx(), id); }
}
