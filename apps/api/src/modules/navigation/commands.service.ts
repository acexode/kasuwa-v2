import { Injectable, NotFoundException } from '@nestjs/common';
import { evaluateFilter, PermissionFlag, type Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { requireFlag } from '../common/foundation';

export const CommandInputSchema = z.object({
  label: z.string().min(1),
  icon: z.string().nullable().optional(),
  actionType: z.enum(['RUN_WORKFLOW', 'OPEN_LINK', 'CREATE_RECORD', 'RUN_FUNCTION', 'OPEN_COMPONENT']),
  // RUN_WORKFLOW { workflowId } | OPEN_LINK { url } | CREATE_RECORD { object, defaults? }
  // | RUN_FUNCTION { appSlug, logicFunctionUniversalId } | OPEN_COMPONENT { appSlug, frontComponentUniversalId }  (from app manifests)
  actionConfig: z.record(z.string(), z.unknown()).default({}),
  availability: z.enum(['GLOBAL', 'OBJECT', 'SINGLE_RECORD', 'SELECTION']).default('GLOBAL'),
  objectId: z.string().uuid().nullable().optional(),
  conditionalAvailability: z.record(z.string(), z.unknown()).nullable().optional(),
  position: z.number().default(0),
  isActive: z.boolean().default(true),
});
export type CommandInput = z.infer<typeof CommandInputSchema>;
export type CommandItem = CommandInput & { id: string };

type Row = {
  id: string; label: string; icon: string | null; action_type: CommandInput['actionType']; action_config: Record<string, unknown>;
  availability: CommandInput['availability']; object_id: string | null; conditional_availability: Record<string, unknown> | null;
  position: number; is_active: boolean;
};
const toItem = (r: Row): CommandItem => ({
  id: r.id, label: r.label, icon: r.icon, actionType: r.action_type, actionConfig: r.action_config, availability: r.availability,
  objectId: r.object_id, conditionalAvailability: r.conditional_availability, position: r.position, isActive: r.is_active,
});

export type CommandContext = { objectId?: string; recordIds?: string[]; record?: unknown };

/** Pure availability check, shared by the API filter and tests. */
export function isCommandAvailable(c: CommandItem, cx: CommandContext): boolean {
  if (!c.isActive) return false;
  const n = cx.recordIds?.length ?? 0;
  const wrongObject = !!c.objectId && cx.objectId !== c.objectId;
  switch (c.availability) {
    case 'GLOBAL': break;
    case 'OBJECT': if (!cx.objectId || wrongObject) return false; break;
    case 'SINGLE_RECORD': if (n !== 1 || wrongObject) return false; break;
    case 'SELECTION': if (n < 1 || wrongObject) return false; break;
  }
  if (c.conditionalAvailability && n === 1) return evaluateFilter(c.conditionalAvailability as Filter, cx.record);
  return true;
}

@Injectable()
export class CommandsService {
  constructor(private readonly dbs: DbService) {}

  async create(ctx: RequestContext, raw: CommandInput): Promise<CommandItem> {
    requireFlag(ctx, PermissionFlag.WORKSPACE);
    const i = CommandInputSchema.parse(raw);
    return this.dbs.withTenantTx(ctx, (tx) => this.createInTx(tx, ctx, i));
  }

  /** The insert, for callers already inside a transaction (app installs). The caller checks permissions. */
  async createInTx(tx: Tx, ctx: Pick<RequestContext, 'tenantId'>, i: CommandInput): Promise<CommandItem> {
    return toItem((await row<Row>(tx, sql`
      insert into command_menu_item (tenant_id, label, icon, action_type, action_config, availability, object_id, conditional_availability, position, is_active)
      values (${ctx.tenantId}, ${i.label}, ${i.icon ?? null}, ${i.actionType}, ${JSON.stringify(i.actionConfig)}::jsonb, ${i.availability}, ${i.objectId ?? null},
              ${i.conditionalAvailability ? JSON.stringify(i.conditionalAvailability) : null}::jsonb, ${i.position}, ${i.isActive}) returning *`))!);
  }

  async replaceInTx(tx: Tx, id: string, i: CommandInput): Promise<void> {
    await tx.execute(sql`update command_menu_item set label = ${i.label}, icon = ${i.icon ?? null}, action_type = ${i.actionType},
      action_config = ${JSON.stringify(i.actionConfig)}::jsonb, availability = ${i.availability}, object_id = ${i.objectId ?? null},
      conditional_availability = ${i.conditionalAvailability ? JSON.stringify(i.conditionalAvailability) : null}::jsonb,
      position = ${i.position}, is_active = ${i.isActive}, updated_at = now() where id = ${id}`);
  }

  async removeInTx(tx: Tx, id: string): Promise<void> {
    await tx.execute(sql`delete from command_menu_item where id = ${id}`);
  }

  async update(ctx: RequestContext, id: string, raw: CommandInput): Promise<CommandItem> {
    requireFlag(ctx, PermissionFlag.WORKSPACE);
    const i = CommandInputSchema.parse(raw);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row<Row>(tx, sql`
        update command_menu_item set label = ${i.label}, icon = ${i.icon ?? null}, action_type = ${i.actionType},
          action_config = ${JSON.stringify(i.actionConfig)}::jsonb, availability = ${i.availability}, object_id = ${i.objectId ?? null},
          conditional_availability = ${i.conditionalAvailability ? JSON.stringify(i.conditionalAvailability) : null}::jsonb,
          position = ${i.position}, is_active = ${i.isActive}, updated_at = now() where id = ${id} returning *`);
      if (!r) throw new NotFoundException('Command not found');
      return toItem(r);
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    requireFlag(ctx, PermissionFlag.WORKSPACE);
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`delete from command_menu_item where id = ${id}`));
  }

  /** Commands the web registry should show in this context. */
  async list(ctx: RequestContext, cx?: CommandContext): Promise<CommandItem[]> {
    const items = (await this.dbs.withTenantTx(ctx, (tx) => rows<Row>(tx, sql`select * from command_menu_item order by position, label`))).map(toItem);
    return cx ? items.filter((c) => isCommandAvailable(c, cx)) : items;
  }
}
