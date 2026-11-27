import { Body, Controller, ForbiddenException, Get, Header, MessageEvent, Put, Query, Sse } from '@nestjs/common';
import { PermissionFlag } from '@kasuwa/shared';
import { Observable, map } from 'rxjs';
import { z } from 'zod';
import { getRequestContext } from '../../core/request-context/request-context';
import { tenantRoute } from '../usage/route';
import { AuditFilter, AuditService } from './audit.service';

function ctxWithAudit() {
  const ctx = getRequestContext();
  if (!ctx.permissionFlags.has(PermissionFlag.AUDIT_LOGS)) throw new ForbiddenException('AUDIT_LOGS permission required');
  return ctx;
}

const FilterQuery = z.object({
  category: z.string().optional(),
  type: z.string().optional(),
  actorId: z.string().optional(),
  object: z.string().optional(),
  recordId: z.string().uuid().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  before: z.coerce.number().int().optional(),
  limit: z.coerce.number().int().optional(),
});

@tenantRoute()
@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get('events')
  async list(@Query() q: unknown) {
    const ctx = ctxWithAudit();
    const r = await this.audit.query(ctx.tenantId, FilterQuery.parse(q) as AuditFilter);
    return { data: r.data, pageInfo: { endCursor: r.nextBefore === null ? null : String(r.nextBefore), hasNextPage: r.nextBefore !== null } };
  }

  @Get('events/export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="audit-log.csv"')
  async exportCsv(@Query() q: unknown) {
    const ctx = ctxWithAudit();
    if (!ctx.permissionFlags.has(PermissionFlag.EXPORT_CSV)) throw new ForbiddenException('EXPORT_CSV permission required');
    const csv = await this.audit.exportCsv(ctx.tenantId, FilterQuery.parse(q) as AuditFilter);
    await this.audit.log(ctx, 'export.created', { object: 'audit_event', payload: { format: 'csv' } });
    return csv;
  }

  @Sse('events/stream')
  stream(): Observable<MessageEvent> {
    const ctx = ctxWithAudit();
    return this.audit.stream(ctx.tenantId).pipe(map((data) => ({ data })));
  }

  @Get('verify')
  async verify() {
    return { data: await this.audit.verify(ctxWithAudit().tenantId) };
  }

  @Get('settings')
  async settings() {
    const ctx = ctxWithAudit();
    return { data: { retentionDays: await this.audit.getRetention(ctx.tenantId) } };
  }

  @Put('settings')
  async setSettings(@Body() body: unknown) {
    const ctx = ctxWithAudit();
    const b = z.object({ retentionDays: z.number().int().min(1).max(1095) }).parse(body);
    await this.audit.setRetention(ctx.tenantId, b.retentionDays);
    await this.audit.log(ctx, 'admin.audit_retention_changed', { payload: { retentionDays: b.retentionDays } });
    return { data: { retentionDays: b.retentionDays } };
  }
}
