import { Injectable } from '@nestjs/common';
import { PermissionFlag } from '@kasuwa/shared';
import { unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { AuditService } from '../audit/audit.service';
import { ConnectionsService } from './connections.service';
import type { CampaignAction } from './provider';

/** Starts, pauses and resumes dialler campaigns through the provider SPI (used by the REST route and the workflow action). */
@Injectable()
export class CampaignControlService {
  constructor(
    private readonly connections: ConnectionsService,
    private readonly permissions: PermissionService,
    private readonly audit: AuditService,
  ) {}

  /** `ctx` must carry TELEPHONY_ADMIN (workflows run as a system actor, which has every flag). */
  async control(ctx: RequestContext, campaign: string, action: CampaignAction, programmeId?: string | null): Promise<{ campaign: string; action: CampaignAction }> {
    this.permissions.assertFlag(ctx, PermissionFlag.TELEPHONY_ADMIN);
    const c = await this.connections.resolve(ctx.tenantId, programmeId);
    if (!c) throw unprocessable('No telephony connection is configured');
    if (!c.provider.campaignControl) throw unprocessable(`The ${c.conn.provider} driver cannot control campaigns`);
    await c.provider.campaignControl(c.conn, campaign, action);
    await this.audit.log(ctx, 'telephony.campaign_control', { payload: { campaign, action } });
    return { campaign, action };
  }
}
