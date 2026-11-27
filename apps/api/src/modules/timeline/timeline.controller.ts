import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { PermissionFlag } from '@kasuwa/shared';
import { getRequestContext } from '../../core/request-context/request-context';
import { requireFlag, TenantRoute } from '../common/foundation';
import { TimelineActivityService } from './timeline.service';

@Controller()
@TenantRoute()
export class TimelineController {
  constructor(private readonly timeline: TimelineActivityService) {}

  @Get('timeline/types')
  async types() {
    return { data: await this.timeline.listTypes(getRequestContext()) };
  }

  @Get('timeline')
  async list(@Query('object') object: string, @Query('id', ParseUUIDPipe) id: string, @Query('limit') limit?: string, @Query('before') before?: string) {
    return { data: await this.timeline.list(getRequestContext(), { object, id }, { limit: limit ? Number(limit) : undefined, before }) };
  }

  /** Per-field opt-out of the timeline diff / audit trail. */
  @Patch('timeline/fields/:fieldId')
  @HttpCode(204)
  async setAudit(@Param('fieldId', ParseUUIDPipe) fieldId: string, @Body() body: { audit: boolean }) {
    const ctx = getRequestContext();
    requireFlag(ctx, PermissionFlag.DATA_MODEL);
    await this.timeline.setFieldAudit(ctx, fieldId, !!body.audit);
  }
}
