import { Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { defaultRecordPageTabs } from './default-layouts';
import { LayoutInputSchema, type Layout, type LayoutInput, type LayoutTab, type LayoutWidget, type TabInput } from './layout.types';
import { applyConditionalDisplay, resolveLayout } from './resolve-layout';

type LayoutRow = {
  id: string; name: string; type: Layout['type']; object_id: string | null; record_type_id: string | null;
  role_ids: string[]; programme_ids: string[]; is_default: boolean;
};
type TabRow = { id: string; layout_id: string; title: string; icon: string | null; layout_mode: 'grid' | 'vertical'; position: number };
type WidgetRow = {
  id: string; tab_id: string; type: LayoutWidget['type']; title: string; config: Record<string, unknown>;
  grid: LayoutWidget['grid']; position: number; conditional_display: Record<string, unknown> | null;
};

@Injectable()
export class LayoutsService {
  constructor(private readonly dbs: DbService) {}

  private async hydrate(tx: Tx, layouts: LayoutRow[]): Promise<Layout[]> {
    if (!layouts.length) return [];
    const ids = layouts.map((l) => l.id);
    const tabs = await rows<TabRow>(tx, sql`select * from page_layout_tab where layout_id = any(${sql.raw(`'{${ids.join(',')}}'::uuid[]`)}) order by position, created_at`);
    const tabIds = tabs.map((t) => t.id);
    const widgets = tabIds.length
      ? await rows<WidgetRow>(tx, sql`select * from page_layout_widget where tab_id = any(${sql.raw(`'{${tabIds.join(',')}}'::uuid[]`)}) order by position, created_at`)
      : [];
    return layouts.map((l) => ({
      id: l.id,
      name: l.name,
      type: l.type,
      objectId: l.object_id,
      recordTypeId: l.record_type_id,
      roleIds: l.role_ids,
      programmeIds: l.programme_ids,
      isDefault: l.is_default,
      tabs: tabs
        .filter((t) => t.layout_id === l.id)
        .map<LayoutTab>((t) => ({
          id: t.id,
          title: t.title,
          icon: t.icon,
          layoutMode: t.layout_mode,
          position: t.position,
          widgets: widgets
            .filter((w) => w.tab_id === t.id)
            .map<LayoutWidget>((w) => ({
              id: w.id, type: w.type, title: w.title, config: w.config, grid: w.grid, position: w.position,
              conditionalDisplay: w.conditional_display,
            })),
        })),
    }));
  }

  private async writeTabs(tx: Tx, ctx: RequestContext, layoutId: string, tabs: TabInput[]): Promise<void> {
    for (const [i, t] of tabs.entries()) {
      const tab = await row<{ id: string }>(tx, sql`
        insert into page_layout_tab (tenant_id, layout_id, title, icon, layout_mode, position)
        values (${ctx.tenantId}, ${layoutId}, ${t.title}, ${t.icon ?? null}, ${t.layoutMode}, ${t.position ?? i}) returning id`);
      for (const [j, w] of t.widgets.entries()) {
        await tx.execute(sql`
          insert into page_layout_widget (tenant_id, tab_id, type, title, config, grid, position, conditional_display)
          values (${ctx.tenantId}, ${tab!.id}, ${w.type}, ${w.title}, ${JSON.stringify(w.config)}::jsonb, ${JSON.stringify(w.grid)}::jsonb,
                  ${w.position ?? j}, ${w.conditionalDisplay ? JSON.stringify(w.conditionalDisplay) : null}::jsonb)`);
      }
    }
  }

  async create(ctx: RequestContext, raw: LayoutInput, isDefault = false): Promise<Layout> {
    const input = LayoutInputSchema.parse(raw); // ids are interpolated into uuid[] literals below, so validate here too
    return this.dbs.withTenantTx(ctx, (tx) => this.createInTx(tx, ctx, input, isDefault));
  }

  /** The insert, for callers already inside a transaction (app installs). */
  async createInTx(tx: Tx, ctx: RequestContext, raw: LayoutInput, isDefault = false): Promise<Layout> {
    const input = LayoutInputSchema.parse(raw);
    const l = await row<LayoutRow>(tx, sql`
      insert into page_layout (tenant_id, name, type, object_id, record_type_id, role_ids, programme_ids, is_default)
      values (${ctx.tenantId}, ${input.name}, ${input.type}, ${input.objectId ?? null}, ${input.recordTypeId ?? null},
              ${sql.raw(`'{${input.roleIds.join(',')}}'::uuid[]`)}, ${sql.raw(`'{${input.programmeIds.join(',')}}'::uuid[]`)}, ${isDefault})
      returning *`);
    await this.writeTabs(tx, ctx, l!.id, input.tabs);
    return (await this.hydrate(tx, [l!]))[0]!;
  }

  async replaceInTx(tx: Tx, ctx: RequestContext, id: string, raw: LayoutInput): Promise<void> {
    const input = LayoutInputSchema.parse(raw);
    await tx.execute(sql`update page_layout set name = ${input.name}, updated_at = now() where id = ${id}`);
    await tx.execute(sql`delete from page_layout_tab where layout_id = ${id}`);
    await this.writeTabs(tx, ctx, id, input.tabs);
  }

  async removeInTx(tx: Tx, id: string): Promise<void> {
    await tx.execute(sql`delete from page_layout where id = ${id} and not is_default`);
  }

  /** Replaces tabs and widgets wholesale: the editor saves the whole layout in one call. */
  async update(ctx: RequestContext, id: string, raw: LayoutInput): Promise<Layout> {
    const input = LayoutInputSchema.parse(raw);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const l = await row<LayoutRow>(tx, sql`
        update page_layout set name = ${input.name}, record_type_id = ${input.recordTypeId ?? null},
          role_ids = ${sql.raw(`'{${input.roleIds.join(',')}}'::uuid[]`)}, programme_ids = ${sql.raw(`'{${input.programmeIds.join(',')}}'::uuid[]`)},
          updated_at = now() where id = ${id} returning *`);
      if (!l) throw new NotFoundException('Layout not found');
      await tx.execute(sql`delete from page_layout_tab where layout_id = ${id}`);
      await this.writeTabs(tx, ctx, id, input.tabs);
      return (await this.hydrate(tx, [l]))[0]!;
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`delete from page_layout where id = ${id} and not is_default returning id`);
      if (!r) throw new NotFoundException('Layout not found (default layouts cannot be deleted)');
    });
  }

  async get(ctx: RequestContext, id: string): Promise<Layout> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const l = await row<LayoutRow>(tx, sql`select * from page_layout where id = ${id}`);
      if (!l) throw new NotFoundException('Layout not found');
      return (await this.hydrate(tx, [l]))[0]!;
    });
  }

  async list(ctx: RequestContext, filter: { type?: string; objectId?: string } = {}): Promise<Layout[]> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const ls = await rows<LayoutRow>(tx, sql`
        select * from page_layout where (${filter.type ?? null}::text is null or type = ${filter.type ?? null})
          and (${filter.objectId ?? null}::uuid is null or object_id = ${filter.objectId ?? null}::uuid)
        order by created_at`);
      return this.hydrate(tx, ls);
    });
  }

  /** Layout for the viewer; falls back to the seeded default. Conditional widgets are filtered by `record`. */
  async resolve(
    ctx: RequestContext,
    q: { type: Layout['type']; objectId: string; recordTypeId?: string | null; record?: unknown },
  ): Promise<Layout | null> {
    const all = await this.list(ctx, { type: q.type, objectId: q.objectId });
    const picked = resolveLayout(all, { roleIds: ctx.roleIds, programmeIds: ctx.programmeIds, recordTypeId: q.recordTypeId });
    if (!picked) return null;
    return q.record === undefined ? picked : applyConditionalDisplay(picked, q.record);
  }

  /** Idempotent: seeds the default record page for every object that has none. */
  async seedDefaults(ctx: RequestContext): Promise<number> {
    const objects = await this.dbs.withTenantTx(ctx, (tx) =>
      rows<{ id: string; label_singular: string }>(tx, sql`
        select o.id, o.label_singular from object_metadata o
        where o.is_active and not exists (select 1 from page_layout p where p.object_id = o.id and p.type = 'RECORD_PAGE' and p.is_default)`));
    for (const o of objects) {
      await this.create(ctx, {
        name: `${o.label_singular} page`, type: 'RECORD_PAGE', objectId: o.id, roleIds: [], programmeIds: [],
        tabs: defaultRecordPageTabs(),
      }, true);
    }
    return objects.length;
  }
}
