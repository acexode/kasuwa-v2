import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { ManifestChange } from '@kasuwa/shared';
import { row, rows, type Tx } from '../../../core/db/db.service';
import type { RequestContext } from '../../../core/request-context/request-context';
import { LayoutsService } from '../../layouts/layouts.service';
import type { LayoutInput } from '../../layouts/layout.types';
import { CommandsService, type CommandInput } from '../../navigation/commands.service';
import { NavigationService } from '../../navigation/navigation.service';
import type { NavItemInput } from '../../navigation/navigation.types';
import { CreateViewSchema } from '../../views/view.schemas';
import { ViewService } from '../../views/view.service';
import { AppsError } from '../errors';
import type { CollectionSyncHandler } from '../ports';

type Scope = { ctx: RequestContext; installationId: string; appSlug: string };
// Manifest items are validated by the manifest schema before they reach a handler, so their fields are read loosely here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Item = Record<string, any>;

/**
 * Applies the manifest's `views`, `pageLayouts`, `navigationItems` and `commandItems` through the S2 and S4 services.
 * It runs inside the install transaction (objects the same manifest creates are not visible to any other transaction),
 * so it uses the services' `*InTx` methods. What it created is remembered in `app_installed_item.ref_id`, which is how
 * an upgrade updates it in place and an uninstall removes it.
 */
@Injectable()
export class ManifestUiHandler implements CollectionSyncHandler {
  readonly collections = ['views', 'pageLayouts', 'navigationItems', 'commandItems'];

  constructor(
    private readonly views: ViewService,
    private readonly layouts: LayoutsService,
    private readonly navigation: NavigationService,
    private readonly commands: CommandsService,
  ) {}

  async apply(tx: Tx, scope: Scope, change: ManifestChange, item: Record<string, unknown> | null): Promise<{ refId?: string } | void> {
    const existing = await row<{ ref_id: string | null }>(tx, sql`select ref_id from app_installed_item where installation_id = ${scope.installationId} and collection = ${change.collection} and universal_id = ${change.universalId}`);
    const ref = existing?.ref_id ?? null;
    if (change.op === 'delete') {
      if (ref) await this.remove(tx, change.collection, ref);
      return;
    }
    if (!item) return;
    const it = item as Item;
    switch (change.collection) {
      case 'views': return { refId: await this.view(tx, scope, it, ref) };
      case 'pageLayouts': return { refId: await this.layout(tx, scope, it, ref) };
      case 'navigationItems': return { refId: await this.navItem(tx, scope, it, ref) };
      case 'commandItems': return { refId: await this.command(tx, scope, it, ref) };
    }
  }

  private async remove(tx: Tx, collection: string, id: string): Promise<void> {
    if (collection === 'views') await this.views.removeInTx(tx, id);
    else if (collection === 'pageLayouts') await this.layouts.removeInTx(tx, id);
    else if (collection === 'navigationItems') await this.navigation.removeInTx(tx, id);
    else await this.commands.removeInTx(tx, id);
  }

  private async objectId(tx: Tx, ref: string): Promise<string> {
    const r = await row<{ id: string }>(tx, sql`select id from object_metadata where api_name = ${ref} or universal_id::text = ${ref} limit 1`);
    if (!r) throw new AppsError('unknown_object', `The manifest refers to object "${ref}", which does not exist in this workspace`, 422);
    return r.id;
  }

  private async exists(tx: Tx, table: 'view' | 'page_layout' | 'navigation_menu_item' | 'command_menu_item', id: string | null): Promise<boolean> {
    if (!id) return false;
    const q = table === 'view' ? sql`select 1 as x from "view" where id = ${id}` : table === 'page_layout' ? sql`select 1 as x from page_layout where id = ${id}`
      : table === 'navigation_menu_item' ? sql`select 1 as x from navigation_menu_item where id = ${id}` : sql`select 1 as x from command_menu_item where id = ${id}`;
    return !!(await row(tx, q));
  }

  private async view(tx: Tx, scope: Scope, v: Item, ref: string | null): Promise<string> {
    const objectId = await this.objectId(tx, String(v.object));
    const fieldIds = new Map((await rows<{ id: string; api_name: string }>(tx, sql`select id, api_name from field_metadata where object_id = ${objectId} and is_active`)).map((f) => [f.api_name, f.id]));
    const fieldId = (name: string): string => {
      const id = fieldIds.get(name);
      if (!id) throw new AppsError('unknown_field', `The view "${v.name}" refers to field "${name}", which does not exist on ${v.object}`, 422);
      return id;
    };
    const input = CreateViewSchema.parse({
      objectId, name: v.name, type: v.type ?? 'TABLE', icon: v.icon ?? null, visibility: 'SHARED',
      filter: (v.filter as Record<string, unknown> | undefined) ?? {},
      sorts: ((v.sorts as { field: string; direction: 'asc' | 'desc' }[] | undefined) ?? []).map((s) => ({ field: s.field, dir: s.direction })),
      groupBy: v.groupBy ? [{ field: v.groupBy, order: 'position', hidden: [] }] : [],
      settings: v.type === 'KANBAN' && v.groupBy ? { kanbanField: v.groupBy } : {},
      fields: ((v.fields as { field: string; width?: number; visible?: boolean }[] | undefined) ?? []).map((f, i) => ({ fieldId: fieldId(f.field), position: i, width: f.width ?? null, isVisible: f.visible ?? true })),
    });
    if (ref && (await this.exists(tx, 'view', ref))) {
      await this.views.replaceInTx(tx, scope.ctx, ref, input);
      return ref;
    }
    return (await this.views.createInTx(tx, scope.ctx, input)).id;
  }

  private async layout(tx: Tx, scope: Scope, l: Item, ref: string | null): Promise<string> {
    const objectId = await this.objectId(tx, String(l.object));
    const widgetType = (t: string): string => (t === 'RELATED_LIST' ? 'RELATED_TABLE' : t);
    const input: LayoutInput = {
      name: String(l.name), type: 'RECORD_PAGE', objectId, roleIds: [], programmeIds: [],
      tabs: ((l.tabs as Item[] | undefined) ?? []).map((t, i) => ({
        title: String(t.title), icon: (t.icon as string | undefined) ?? null, layoutMode: 'vertical' as const, position: i,
        widgets: ((t.widgets as Item[] | undefined) ?? []).map((w, j) => ({
          type: widgetType(String(w.type)) as never, title: String(w.title), position: j, grid: { x: 0, y: j * 6, w: 12, h: 6 },
          config: {
            ...((w.config as Record<string, unknown> | undefined) ?? {}),
            ...(w.frontComponentUniversalId ? { frontComponentUniversalId: w.frontComponentUniversalId, appSlug: scope.appSlug, component: `app:${scope.appSlug}:${String(w.frontComponentUniversalId)}` } : {}),
          },
        })),
      })),
    };
    if (ref && (await this.exists(tx, 'page_layout', ref))) {
      await this.layouts.replaceInTx(tx, scope.ctx, ref, input);
      return ref;
    }
    return (await this.layouts.createInTx(tx, scope.ctx, input)).id;
  }

  /** Folder named by the item's `folder`, created on first use (tenant scope). */
  private async folderId(tx: Tx, scope: Scope, label: string): Promise<string> {
    const f = await row<{ id: string }>(tx, sql`select id from navigation_menu_item where type = 'FOLDER' and label = ${label} and member_id is null and parent_id is null limit 1`);
    if (f) return f.id;
    return (await this.navigation.createInTx(tx, scope.ctx, { type: 'FOLDER', label, target: {}, scope: 'tenant' })).id;
  }

  private async navItem(tx: Tx, scope: Scope, n: Item, ref: string | null): Promise<string> {
    const target = n.target as Item;
    let input: NavItemInput;
    if (target.kind === 'object') {
      const viewRef = target.view ? await row<{ ref_id: string | null }>(tx, sql`select ref_id from app_installed_item where installation_id = ${scope.installationId} and collection = 'views' and universal_id::text = ${String(target.view)}`) : null;
      input = viewRef?.ref_id
        ? { type: 'VIEW', label: n.label, icon: n.icon ?? null, target: { viewId: viewRef.ref_id, objectApiName: target.object }, scope: 'tenant' }
        : { type: 'OBJECT', label: n.label, icon: n.icon ?? null, target: { objectApiName: target.object }, scope: 'tenant' };
    } else if (target.kind === 'link') {
      input = { type: 'LINK', label: n.label, icon: n.icon ?? null, target: { url: target.url }, scope: 'tenant' };
    } else {
      input = { type: 'LINK', label: n.label, icon: n.icon ?? null, target: { url: '', frontComponentUniversalId: target.frontComponentUniversalId, appSlug: scope.appSlug }, scope: 'tenant' };
    }
    input.position = n.position;
    input.parentId = n.folder ? await this.folderId(tx, scope, String(n.folder)) : null;
    if (ref && (await this.exists(tx, 'navigation_menu_item', ref))) {
      await this.navigation.replaceInTx(tx, ref, input);
      return ref;
    }
    return (await this.navigation.createInTx(tx, scope.ctx, input)).id;
  }

  private async command(tx: Tx, scope: Scope, c: Item, ref: string | null): Promise<string> {
    const a = c.action as Item;
    const objects = ((c.availability as Item | undefined)?.objects as string[] | undefined) ?? [];
    const kind = ((c.availability as Item | undefined)?.scope as string | undefined) ?? 'global';
    const objectId = objects[0] ? await this.objectId(tx, objects[0]) : null;
    const input: CommandInput = {
      label: String(c.label), icon: c.icon ?? null,
      actionType: a.kind === 'function' ? 'RUN_FUNCTION' : 'OPEN_COMPONENT',
      actionConfig: a.kind === 'function' ? { appSlug: scope.appSlug, logicFunctionUniversalId: a.logicFunctionUniversalId } : { appSlug: scope.appSlug, frontComponentUniversalId: a.frontComponentUniversalId },
      availability: kind === 'single_record' ? 'SINGLE_RECORD' : kind === 'bulk_records' ? 'SELECTION' : objectId ? 'OBJECT' : 'GLOBAL',
      objectId, position: 0, isActive: true,
    };
    if (ref && (await this.exists(tx, 'command_menu_item', ref))) {
      await this.commands.replaceInTx(tx, ref, input);
      return ref;
    }
    return (await this.commands.createInTx(tx, scope.ctx, input)).id;
  }
}
