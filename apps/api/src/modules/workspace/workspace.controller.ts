import { Body, Controller, Delete, Get, HttpCode, Patch, Post, Put } from '@nestjs/common';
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
