import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PermissionFlag } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { requireFlag } from '../common/foundation';
import { buildNavTree, wouldCycle } from './build-tree';
import { NavItemInputSchema, type NavItem, type NavItemInput, type NavNode } from './navigation.types';

type Row = {
  id: string; member_id: string | null; parent_id: string | null; type: NavItem['type']; label: string;
  icon: string | null; target: Record<string, unknown>; position: number;
};
const toItem = (r: Row): NavItem => ({
  id: r.id, memberId: r.member_id, parentId: r.parent_id, type: r.type, label: r.label, icon: r.icon, target: r.target, position: r.position,
});

@Injectable()
export class NavigationService {
  constructor(private readonly dbs: DbService) {}

  /** Tenant items plus the caller's own items, as one tree each. */
  async get(ctx: RequestContext): Promise<{ tenant: NavNode[]; personal: NavNode[] }> {
    const items = await this.dbs.withTenantTx(ctx, (tx) =>
      rows<Row>(tx, sql`select * from navigation_menu_item i where (member_id is null or member_id = ${ctx.memberId})
        and not exists (select 1 from navigation_item_hidden h where h.item_id = i.id and (h.role_id is null or h.role_id = any(${sql.raw(`'{${ctx.roleIds.filter((r) => /^[0-9a-f-]{36}$/i.test(r)).join(',')}}'::uuid[]`)})))
        order by position`));
    const all = items.map(toItem);
    return { tenant: buildNavTree(all.filter((i) => !i.memberId)), personal: buildNavTree(all.filter((i) => i.memberId)) };
  }

  /** The editor's view: every tenant item (nothing filtered out) plus which items each role does not see. `roleId` null means hidden for everyone. */
  async getForEditing(ctx: RequestContext): Promise<{ tenant: NavNode[]; hidden: { itemId: string; roleId: string | null }[] }> {
    requireFlag(ctx, PermissionFlag.WORKSPACE);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const items = await rows<Row>(tx, sql`select * from navigation_menu_item where member_id is null order by position`);
      const hidden = await rows<{ itemId: string; roleId: string | null }>(tx, sql`select item_id as "itemId", role_id as "roleId" from navigation_item_hidden`);
      return { tenant: buildNavTree(items.map(toItem)), hidden };
    });
  }

  /** Replaces the hidden set for one audience (a role, or everyone when `roleId` is null). */
  async setHidden(ctx: RequestContext, roleId: string | null, itemIds: string[]): Promise<void> {
    requireFlag(ctx, PermissionFlag.WORKSPACE);
    await this.dbs.withTenantTx(ctx, async (tx) => {
      if (roleId && !(await row(tx, sql`select 1 from role where id = ${roleId}`))) throw new NotFoundException('Role not found');
      await tx.execute(sql`delete from navigation_item_hidden where role_id is not distinct from ${roleId}::uuid`);
      for (const id of new Set(itemIds)) {
        await tx.execute(sql`insert into navigation_item_hidden (tenant_id, item_id, role_id)
          select ${ctx.tenantId}, id, ${roleId} from navigation_menu_item where id = ${id} and member_id is null`);
      }
    });
  }

  async create(ctx: RequestContext, raw: NavItemInput): Promise<NavItem> {
    const input = NavItemInputSchema.parse(raw);
    if (input.scope === 'tenant') requireFlag(ctx, PermissionFlag.WORKSPACE);
    else if (!ctx.memberId) throw new BadRequestException('Personal items need a member');
    return this.dbs.withTenantTx(ctx, (tx) => this.createInTx(tx, ctx, input));
  }

  /** The insert, for callers already inside a transaction (app installs). Permission checks are the caller's. */
  async createInTx(tx: Tx, ctx: Pick<RequestContext, 'tenantId' | 'memberId'>, input: NavItemInput): Promise<NavItem> {
    const member = input.scope === 'tenant' ? null : ctx.memberId;
    const pos = input.position ?? (await row<{ p: number }>(tx, sql`
      select coalesce(max(position), 0) + 1 as p from navigation_menu_item
      where parent_id is not distinct from ${input.parentId ?? null}::uuid and member_id is not distinct from ${member}::uuid`))!.p;
    const r = await row<Row>(tx, sql`
      insert into navigation_menu_item (tenant_id, member_id, parent_id, type, label, icon, target, position)
      values (${ctx.tenantId}, ${member}, ${input.parentId ?? null}, ${input.type}, ${input.label}, ${input.icon ?? null},
              ${JSON.stringify(input.target)}::jsonb, ${pos}) returning *`);
    return toItem(r!);
  }

  async replaceInTx(tx: Tx, id: string, input: NavItemInput): Promise<void> {
    await tx.execute(sql`update navigation_menu_item set type = ${input.type}, label = ${input.label}, icon = ${input.icon ?? null}, parent_id = ${input.parentId ?? null},
      target = ${JSON.stringify(input.target)}::jsonb, position = coalesce(${input.position ?? null}::double precision, position), updated_at = now() where id = ${id}`);
  }

  async removeInTx(tx: Tx, id: string): Promise<void> {
    await tx.execute(sql`delete from navigation_menu_item where id = ${id}`);
  }

  async update(
    ctx: RequestContext,
    id: string,
    patch: Partial<Pick<NavItemInput, 'label' | 'icon' | 'target' | 'parentId' | 'position'>>,
  ): Promise<NavItem> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<Row>(tx, sql`select * from navigation_menu_item where id = ${id}`);
      if (!cur) throw new NotFoundException('Item not found');
      if (!cur.member_id) requireFlag(ctx, PermissionFlag.WORKSPACE);
      else if (cur.member_id !== ctx.memberId) throw new NotFoundException('Item not found');
      if (patch.parentId !== undefined) {
        const all = (await rows<Row>(tx, sql`select * from navigation_menu_item`)).map(toItem);
        if (wouldCycle(all, id, patch.parentId)) throw new BadRequestException('Item cannot be moved under itself');
      }
      const r = await row<Row>(tx, sql`
        update navigation_menu_item set
          label = coalesce(${patch.label ?? null}, label),
          icon = case when ${patch.icon !== undefined} then ${patch.icon ?? null} else icon end,
          target = coalesce(${patch.target ? JSON.stringify(patch.target) : null}::jsonb, target),
          parent_id = case when ${patch.parentId !== undefined} then ${patch.parentId ?? null}::uuid else parent_id end,
          position = coalesce(${patch.position ?? null}::double precision, position),
          updated_at = now()
        where id = ${id} returning *`);
      return toItem(r!);
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<Row>(tx, sql`select * from navigation_menu_item where id = ${id}`);
      if (!cur || (cur.member_id && cur.member_id !== ctx.memberId)) throw new NotFoundException('Item not found');
      if (!cur.member_id) requireFlag(ctx, PermissionFlag.WORKSPACE);
      await tx.execute(sql`delete from navigation_menu_item where id = ${id}`);
    });
  }

  /** Reorders siblings in one call: `ids` is the desired order. */
  async reorder(ctx: RequestContext, ids: string[]): Promise<void> {
    const admin = ctx.permissionFlags.has(PermissionFlag.WORKSPACE);
    await this.dbs.withTenantTx(ctx, async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx.execute(sql`update navigation_menu_item set position = ${i + 1}, updated_at = now()
          where id = ${id} and (member_id = ${ctx.memberId} or (member_id is null and ${admin}))`);
      }
    });
  }

  /** Favourite = personal RECORD item. Toggling twice removes it. */
  async toggleFavourite(ctx: RequestContext, target: { object: string; recordId: string }, label: string): Promise<{ favourite: boolean }> {
    if (!ctx.memberId) throw new BadRequestException('Favourites need a member');
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const existing = await row<{ id: string }>(tx, sql`
        select id from navigation_menu_item where member_id = ${ctx.memberId} and type = 'RECORD'
          and target->>'recordId' = ${target.recordId}`);
      if (existing) {
        await tx.execute(sql`delete from navigation_menu_item where id = ${existing.id}`);
        return { favourite: false };
      }
      await tx.execute(sql`
        insert into navigation_menu_item (tenant_id, member_id, type, label, target, position)
        values (${ctx.tenantId}, ${ctx.memberId}, 'RECORD', ${label}, ${JSON.stringify(target)}::jsonb,
                (select coalesce(max(position), 0) + 1 from navigation_menu_item where member_id = ${ctx.memberId}))`);
      return { favourite: true };
    });
  }

  /** Seeds one OBJECT item per active object (alphabetical) if the tenant menu is empty. */
  async seedDefaults(ctx: RequestContext): Promise<number> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const has = await row(tx, sql`select 1 from navigation_menu_item where member_id is null limit 1`);
      if (has) return 0;
      const objs = await rows<{ api_name: string; label_plural: string; icon: string | null }>(tx, sql`
        select api_name, label_plural, icon from object_metadata
        where is_active and api_name not in ('note','task','attachment','timeline_activity') order by label_plural`);
      for (const [i, o] of objs.entries()) {
        await tx.execute(sql`insert into navigation_menu_item (tenant_id, type, label, icon, target, position)
          values (${ctx.tenantId}, 'OBJECT', ${o.label_plural}, ${o.icon}, ${JSON.stringify({ objectApiName: o.api_name })}::jsonb, ${i + 1})`);
      }
      await tx.execute(sql`insert into navigation_menu_item (tenant_id, type, label, icon, target, position)
        values (${ctx.tenantId}, 'LINK', 'My tasks', 'check-square', '{"url":"/tasks"}'::jsonb, ${objs.length + 1})`);
      return objs.length + 1;
    });
  }
}

