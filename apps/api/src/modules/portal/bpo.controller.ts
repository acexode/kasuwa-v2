import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Portal, PortalRequire, PortalRoute, type PortalPrincipal } from './portal-auth';
import { BpoPortalService } from './bpo.service';

/** BPO client portal (K25). Stakeholders only ever reach programmes they were granted. */
@Controller('portal/bpo')
@PortalRoute({ kind: 'bpo' })
export class BpoPortalController {
  constructor(private readonly svc: BpoPortalService) {}

  @Get('programmes') async programmes(@Portal() p: PortalPrincipal) { return { data: await this.svc.programmes(p), meta: { capabilities: this.svc.capabilities() } }; }

  @Get('programmes/:pid/dashboard') @PortalRequire({ kind: 'bpo', perms: ['bpo.dashboard'] })
  dashboard(@Portal() p: PortalPrincipal, @Param('pid', ParseUUIDPipe) pid: string) { return this.svc.dashboard(p, pid); }
  @Get('programmes/:pid/reports') @PortalRequire({ kind: 'bpo', perms: ['bpo.reports'] })
  reports(@Portal() p: PortalPrincipal, @Param('pid', ParseUUIDPipe) pid: string) { return this.svc.reports(p, pid); }
  @Get('programmes/:pid/reports/:kind/download') @PortalRequire({ kind: 'bpo', perms: ['bpo.reports'] })
  async downloadReport(@Portal() p: PortalPrincipal, @Param('pid', ParseUUIDPipe) pid: string, @Param('kind') kind: string, @Query('period') period: string | undefined, @Query('format') format: string | undefined, @Res() res: Response) {
    const f = await this.svc.reportFile(p, pid, kind, period, format);
    res.set({ 'content-type': f.contentType, 'content-disposition': `attachment; filename="${f.filename}"`, 'cache-control': 'private, no-store' }).send(f.content);
  }
  @Get('programmes/:pid/tickets') @PortalRequire({ kind: 'bpo', perms: ['bpo.tickets'] })
  tickets(@Portal() p: PortalPrincipal, @Param('pid', ParseUUIDPipe) pid: string, @Query('status') status?: string, @Query('limit') limit?: string) { return this.svc.tickets(p, pid, { status, limit: limit ? Number(limit) : undefined }); }
  @Get('programmes/:pid/usage') @PortalRequire({ kind: 'bpo', perms: ['bpo.usage'] })
  usage(@Portal() p: PortalPrincipal, @Param('pid', ParseUUIDPipe) pid: string, @Query('period') period?: string) { return this.svc.usage(p, pid, period); }
  @Get('programmes/:pid/scripts') @PortalRequire({ kind: 'bpo', perms: ['bpo.scripts'] })
  scripts(@Portal() p: PortalPrincipal, @Param('pid', ParseUUIDPipe) pid: string) { return this.svc.scripts(p, pid); }
  @Post('programmes/:pid/scripts/:scriptId/decision') @PortalRequire({ kind: 'bpo', perms: ['bpo.scripts'] })
  async decide(@Portal() p: PortalPrincipal, @Param('pid', ParseUUIDPipe) pid: string, @Param('scriptId') scriptId: string, @Body() body: unknown) { return { data: await this.svc.decideScript(p, pid, scriptId, body) }; }
  @Get('programmes/:pid/recordings') @PortalRequire({ kind: 'bpo', perms: ['bpo.recordings'] })
  recordings(@Portal() p: PortalPrincipal, @Param('pid', ParseUUIDPipe) pid: string, @Query('limit') limit?: string) { return this.svc.recordings(p, pid, limit ? Number(limit) : undefined); }
  @Get('programmes/:pid/recordings/:rid/url') @PortalRequire({ kind: 'bpo', perms: ['bpo.recordings'] })
  async recordingUrl(@Portal() p: PortalPrincipal, @Param('pid', ParseUUIDPipe) pid: string, @Param('rid') rid: string) { return { data: await this.svc.recordingUrl(p, pid, rid) }; }
  @Get('programmes/:pid/qa') @PortalRequire({ kind: 'bpo', perms: ['bpo.qa'] })
  qa(@Portal() p: PortalPrincipal, @Param('pid', ParseUUIDPipe) pid: string, @Query('limit') limit?: string) { return this.svc.qa(p, pid, limit ? Number(limit) : undefined); }
}
