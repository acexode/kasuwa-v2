import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { PermissionFlag } from '@kasuwa/shared';
import { currentCtx, RequireFlags } from '../security/http';
import { WorkspaceService } from './workspace.service';

const data = <T>(d: T) => ({ data: d });

@Controller('workspace')
export class WorkspaceController {
  constructor(private readonly ws: WorkspaceService) {}

  @Get() @RequireFlags()
  async get() { return data(await this.ws.get(currentCtx())); }

  @Patch() @RequireFlags(PermissionFlag.WORKSPACE)
  async update(@Body() b: unknown) { return data(await this.ws.update(currentCtx(), b)); }

  @Get('domain') @RequireFlags(PermissionFlag.WORKSPACE)
  async domain() { return data(await this.ws.getDomain(currentCtx())); }

  @Put('domain') @RequireFlags(PermissionFlag.WORKSPACE)
  async setDomain(@Body() b: { domain: string }) { return data(await this.ws.setDomain(currentCtx(), b.domain)); }

  @Post('domain/verify') @RequireFlags(PermissionFlag.WORKSPACE)
  async verify() { return data(await this.ws.verifyDomain(currentCtx())); }

  @Delete('domain') @RequireFlags(PermissionFlag.WORKSPACE) @HttpCode(204)
  async remove() { await this.ws.removeDomain(currentCtx()); }
}

/** Customer-facing pages (booking, survey, e-signature, unsubscribe) call this to show the workspace's own name and logo. Public by design; reads three settings only. */
@ApiExcludeController()
@Controller('public/branding')
export class PublicBrandingController {
  constructor(private readonly ws: WorkspaceService) {}

  @Get(':tenant')
  async get(@Param('tenant') tenant: string) { return data(await this.ws.publicBranding(tenant)); }
}
