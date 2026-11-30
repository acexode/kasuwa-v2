import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { WFM_PORT, type AdherenceRow, type WfmPort } from './ports';

/**
 * WFM hooks. Outbound: agent-state and call events are outbox events (`agent.state_changed`, `call.*`) the WFM team subscribes to.
 * Inbound: schedule adherence through `WFM_PORT`; without a binding the answer is `configured: false`.
 */
@Injectable()
export class WfmService {
  constructor(
    private readonly db: DbService,
    private readonly permissions: PermissionService,
    @Optional() @Inject(WFM_PORT) private readonly port?: WfmPort,
  ) {}

  async adherence(ctx: RequestContext): Promise<{ configured: boolean; rows: AdherenceRow[] }> {
    this.permissions.assertFlag(ctx, 'TELEPHONY_ADMIN');
    if (!this.port) return { configured: false, rows: [] };
    const members = await this.db.withTenantTx(ctx, (tx) => rows<{ member_id: string }>(tx, sql`select distinct member_id from telephony_agent where member_id is not null`));
    return this.port.scheduleAdherence(ctx, members.map((m) => m.member_id), new Date());
  }
}
