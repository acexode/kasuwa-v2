import { Body, CanActivate, Controller, ExecutionContext, Get, HttpCode, Injectable, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { JwtAuthGuard, type KasuwaRequest } from '../../core/auth/guards';
import { badRequest, forbidden, unauthorized } from '../security/errors';
import { currentCtx, RequireFlags } from '../security/http';
import { WorkspaceAdminService } from './workspace-admin.service';

const data = <T>(d: T) => ({ data: d });
const Toggle = z.object({ enabled: z.boolean() });

@Controller('workspace')
export class WorkspaceExtrasController {
  constructor(private readonly svc: WorkspaceAdminService) {}

  @Get('lab') @RequireFlags()
  async lab() { return data(await this.svc.lab(currentCtx())); }

  @Put('lab/:key') @RequireFlags(PermissionFlag.WORKSPACE)
  async setLab(@Param('key') key: string, @Body() b: unknown) {
    const p = Toggle.safeParse(b);
    if (!p.success) throw badRequest('enabled must be a boolean');
    return data(await this.svc.setLab(currentCtx(), key, p.data.enabled));
  }

  @Get('legal') @RequireFlags()
  async legal() { return data(await this.svc.legal(currentCtx())); }

  @Put('legal') @RequireFlags(PermissionFlag.WORKSPACE)
  async updateLegal(@Body() b: unknown) { return data(await this.svc.updateLegal(currentCtx(), b)); }

  @Post('legal/accept-dpa') @RequireFlags(PermissionFlag.WORKSPACE)
  async acceptDpa() { return data(await this.svc.acceptDpa(currentCtx())); }

  @Get('owner') @RequireFlags()
  async owner() {
    const ctx = currentCtx();
    const id = await this.svc.ownerMemberId(ctx);
    return data({ memberId: id, isOwner: !!id && id === ctx.memberId });
  }

  /** Soft-deletes the workspace. Owner only, and the caller must retype the workspace address. */
  @Post('delete') @RequireFlags(PermissionFlag.WORKSPACE) @HttpCode(204)
  async remove(@Body() b: { confirm?: string }) { await this.svc.deleteWorkspace(currentCtx(), String(b?.confirm ?? '')); }
}

@Injectable()
export class InstanceAdminGuard implements CanActivate {
  constructor(private readonly svc: WorkspaceAdminService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<KasuwaRequest>();
    const userId = req.principal?.userId;
    if (!userId) throw unauthorized('Sign in required');
    if (!(await this.svc.isInstanceAdmin(userId))) throw forbidden('Instance administrators only');
    return true;
  }
}

/** Instance-wide operator console. Gated by a per-user instance-admin grant, never by a tenant permission flag. */
/** Restore works for a signed-in user without a tenant header: a deleted workspace is closed to the normal tenant guard. */
@Controller('tenants')
export class WorkspaceRestoreController {
  constructor(private readonly svc: WorkspaceAdminService) {}

  @Post(':slug/restore') @UseGuards(JwtAuthGuard) @HttpCode(204)
  async restore(@Param('slug') slug: string, @Req() req: KasuwaRequest) {
    if (!req.principal?.userId) throw unauthorized('Sign in required');
    await this.svc.restoreWorkspace(req.principal.userId, slug);
  }
}

@Controller('admin')
export class InstanceAdminController {
  constructor(private readonly svc: WorkspaceAdminService) {}

  /** Any signed-in user may ask whether they are an instance admin (the UI uses it to show or hide the section). */
  @Get('access') @UseGuards(JwtAuthGuard)
  async access(@Req() req: KasuwaRequest) {
    return data({ isInstanceAdmin: req.principal?.userId ? await this.svc.isInstanceAdmin(req.principal.userId) : false });
  }

  @Get('health') @UseGuards(JwtAuthGuard, InstanceAdminGuard)
  async health() { return data(await this.svc.health()); }

  @Get('queues') @UseGuards(JwtAuthGuard, InstanceAdminGuard)
  async queues() { return data(await this.svc.queues()); }

  @Get('queues/:name/jobs') @UseGuards(JwtAuthGuard, InstanceAdminGuard)
  async jobs(@Param('name') name: string, @Query('state') state = 'failed') {
    if (!['failed', 'waiting', 'active', 'delayed', 'completed'].includes(state)) throw badRequest('Unknown job state');
    return data(await this.svc.queueJobs(name, state as 'failed'));
  }

  @Get('workers') @UseGuards(JwtAuthGuard, InstanceAdminGuard)
  async workers() { return data(await this.svc.workers()); }

  @Get('apps/health') @UseGuards(JwtAuthGuard, InstanceAdminGuard)
  async appsHealth() { return data(await this.svc.appsHealth()); }

  @Get('config') @UseGuards(JwtAuthGuard, InstanceAdminGuard)
  config() { return data(this.svc.configVariables()); }

  @Get('workspaces') @UseGuards(JwtAuthGuard, InstanceAdminGuard)
  async workspaces() { return data(await this.svc.workspaces()); }

  @Put('workspaces/:id/flags/:key') @UseGuards(JwtAuthGuard, InstanceAdminGuard) @HttpCode(204)
  async flag(@Param('id') id: string, @Param('key') key: string, @Body() b: unknown) {
    const p = Toggle.safeParse(b);
    if (!p.success) throw badRequest('enabled must be a boolean');
    await this.svc.setWorkspaceFlag(id, key, p.data.enabled);
  }
}
