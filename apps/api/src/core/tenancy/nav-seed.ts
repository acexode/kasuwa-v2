import { sql } from 'drizzle-orm';
import { RAIL_DESTINATIONS, RAIL_PRESETS, type BusinessKind } from '@kasuwa/shared';
import { row, rows, type Tx } from '../db/db.service';

/**
 * Seeds a workspace's menu for its business type: the sidebar destinations in that type's order first, then every other
 * active object (alphabetical) so nothing is missing from "More", then the personal-tasks link. Does nothing if the workspace
 * already has a menu (unless replacing). Returns the number of items created.
 */
export async function seedMenuForKind(tx: Tx, tenantId: string, kind: BusinessKind, replace = false): Promise<number> {
  // replace: an admin chose a different layout, so the current workspace menu (and its hidden marks) is swapped out.
  if (replace) await tx.execute(sql`delete from navigation_menu_item where tenant_id = ${tenantId} and member_id is null`);
  if (await row(tx, sql`select 1 from navigation_menu_item where tenant_id = ${tenantId} and member_id is null limit 1`)) return 0;
  const keys = RAIL_PRESETS[kind];
  let pos = 0;
  const insert = async (type: string, label: string, icon: string | null, target: Record<string, unknown>) => {
    pos += 1;
    await tx.execute(sql`insert into navigation_menu_item (tenant_id, type, label, icon, target, position)
      values (${tenantId}, ${type}, ${label}, ${icon}, ${JSON.stringify(target)}::jsonb, ${pos})`);
  };
  for (const k of keys) {
    const d = RAIL_DESTINATIONS[k];
    await insert(d.type, d.label, d.icon, d.target);
  }
  const used = new Set(keys.map((k) => RAIL_DESTINATIONS[k].target.objectApiName).filter(Boolean));
  const objs = await rows<{ api_name: string; label_plural: string; icon: string | null }>(tx, sql`
    select api_name, label_plural, icon from object_metadata
    where tenant_id = ${tenantId} and is_active and api_name not in ('note','task','attachment','timeline_activity') order by label_plural`);
  for (const o of objs) {
    if (!used.has(o.api_name)) await insert('OBJECT', o.label_plural, o.icon, { objectApiName: o.api_name });
  }
  await insert('LINK', 'My tasks', 'check-square', { url: '/tasks' });
  return pos;
}
