import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { NotFoundError } from '../mail-common/error-filter';

export type ChannelView = {
  id: string; connected_account_id: string; type: string; handle: string; visibility: string; contact_auto_creation: string; exclude_non_professional: boolean; exclude_groups: boolean;
  exclude_bulk: boolean; folder_policy: string; writeback_enabled: boolean; is_sync_enabled: boolean; sync_stage: string; sync_error: string | null; last_synced_at: string | null; inbound_address: string | null;
};

export type ChannelPatch = Partial<{
  visibility: 'metadata' | 'subject' | 'share_everything'; contactAutoCreation: 'sent_and_received' | 'sent' | 'none'; excludeNonProfessional: boolean; excludeGroups: boolean;
  excludeBulk: boolean; folderPolicy: 'all' | 'selected'; writebackEnabled: boolean; isSyncEnabled: boolean;
}>;

const COLS = sql`c.id, c.connected_account_id, c.type, c.handle, c.visibility, c.contact_auto_creation, c.exclude_non_professional, c.exclude_groups, c.exclude_bulk, c.folder_policy,
  c.writeback_enabled, c.is_sync_enabled, c.sync_stage, c.sync_error, c.last_synced_at, c.inbound_address`;

/** Channel settings screen: visibility, contact-creation policy, import filters, folders. Owner (or tenant accounts) only. */
@Injectable()
export class ChannelsService {
  constructor(private readonly db: DbService) {}

  list(ctx: RequestContext): Promise<ChannelView[]> {
    return this.db.withTenantTx(ctx, (tx) =>
      rows<ChannelView>(tx, sql`select ${COLS} from message_channel c join connected_account a on a.id = c.connected_account_id where c.tenant_id = ${ctx.tenantId} and (a.owner_member_id is null or a.owner_member_id = ${ctx.memberId}) order by c.created_at`),
    );
  }

  private async owned(tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0], ctx: RequestContext, id: string): Promise<void> {
    const ok = await row(tx, sql`select 1 from message_channel c join connected_account a on a.id = c.connected_account_id where c.id = ${id} and c.tenant_id = ${ctx.tenantId} and (a.owner_member_id = ${ctx.memberId} or a.owner_member_id is null)`);
    if (!ok) throw new NotFoundError('Channel not found');
  }

  async update(ctx: RequestContext, id: string, p: ChannelPatch): Promise<ChannelView> {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.owned(tx, ctx, id);
      await tx.execute(
        sql`update message_channel set visibility = coalesce(${p.visibility ?? null}, visibility), contact_auto_creation = coalesce(${p.contactAutoCreation ?? null}, contact_auto_creation),
          exclude_non_professional = coalesce(${p.excludeNonProfessional ?? null}, exclude_non_professional), exclude_groups = coalesce(${p.excludeGroups ?? null}, exclude_groups),
          exclude_bulk = coalesce(${p.excludeBulk ?? null}, exclude_bulk), folder_policy = coalesce(${p.folderPolicy ?? null}, folder_policy),
          writeback_enabled = coalesce(${p.writebackEnabled ?? null}, writeback_enabled), is_sync_enabled = coalesce(${p.isSyncEnabled ?? null}, is_sync_enabled), updated_at = now() where id = ${id}`,
      );
      return (await row<ChannelView>(tx, sql`select ${COLS} from message_channel c where c.id = ${id}`))!;
    });
  }

  async folders(ctx: RequestContext, channelId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.owned(tx, ctx, channelId);
      return rows<{ id: string; external_id: string; name: string; role: string | null; is_synced: boolean }>(tx, sql`select id, external_id, name, role, is_synced from message_folder where channel_id = ${channelId} order by name`);
    });
  }

  async setFolderSynced(ctx: RequestContext, channelId: string, folderId: string, isSynced: boolean): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      await this.owned(tx, ctx, channelId);
      await tx.execute(sql`update message_folder set is_synced = ${isSynced} where id = ${folderId} and channel_id = ${channelId}`);
    });
  }
}
