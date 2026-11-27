import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { NotificationService } from '../notifications/notifications.service';
import { LogPortalMail, PORTAL_MAIL_PORT, type PortalMailPort } from '../portal/ports';

/** Tells staff (in-app) and partner users (email) about partner-programme events. Never throws: delivery must not break a write. */
@Injectable()
export class PartnerNotifier {
  private readonly log = new Logger(PartnerNotifier.name);

  constructor(
    private readonly dbs: DbService,
    @Optional() private readonly notifications?: NotificationService,
    @Optional() @Inject(PORTAL_MAIL_PORT) private readonly mail: PortalMailPort = new LogPortalMail(),
  ) {}

  /** The partner's owner, or every member whose role carries PARTNERS_MANAGE when there is no owner. */
  async staffFor(tenantId: string, partnerId: string): Promise<string[]> {
    const ctx = systemContext(tenantId);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const p = await row<{ owner_id: string | null }>(tx, sql`select owner_id from partner where id = ${partnerId}`);
      if (p?.owner_id) return [p.owner_id];
      const m = await rows<{ target_id: string }>(tx, sql`
        select distinct ra.target_id from role_assignment ra join role_permission_flag f on f.role_id = ra.role_id
        where ra.target_type = 'member' and f.flag = 'PARTNERS_MANAGE'`);
      return m.map((x) => x.target_id);
    });
  }

  async notifyStaff(tenantId: string, partnerId: string, type: string, title: string, body: string): Promise<void> {
    try {
      const memberIds = await this.staffFor(tenantId, partnerId);
      if (memberIds.length) await this.notifications?.notify(tenantId, { memberIds, type, title, body, link: null });
    } catch (e) {
      this.log.warn(`staff notification failed: ${(e as Error).message}`);
    }
  }

  async notifyPartnerUsers(tenantId: string, partnerId: string, subject: string, text: string): Promise<void> {
    try {
      const users = await this.dbs.withTenantTx(systemContext(tenantId), (tx) =>
        rows<{ email: string }>(tx, sql`select email from portal_user where partner_id = ${partnerId} and status = 'active'`));
      for (const u of users) await this.mail.send({ to: u.email, subject, text });
    } catch (e) {
      this.log.warn(`partner email failed: ${(e as Error).message}`);
    }
  }
}
