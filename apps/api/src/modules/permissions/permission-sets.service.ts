import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ALL_PERMISSION_FLAGS } from '@kasuwa/shared';
import { z } from 'zod';
import { DbService, row, rows, Tx } from '../../core/db/db.service';
import { RequestContext } from '../../core/request-context/request-context';
import { badRequest, notFound } from '../security/errors';
import { emitEvent } from '../security/settings.service';
import { ObjectPermissionInput } from './roles.service';

export const PermissionSetInput = z
  .object({
    label: z.string().trim().min(1).max(80),
    description: z.string().max(500).nullable(),
    flags: z.array(z.string()).max(100),
    canReadAll: z.boolean(),
    canCreateAll: z.boolean(),
    canUpdateAll: z.boolean(),
    canSoftDeleteAll: z.boolean(),
    canDestroyAll: z.boolean(),
  })
  .partial()
  .strict();

type SetRow = { id: string; label: string; description: string | null; flags: string[]; can_read_all: boolean; can_create_all: boolean; can_update_all: boolean; can_soft_delete_all: boolean; can_destroy_all: boolean };
const present = (s: SetRow) => ({ id: s.id, label: s.label, description: s.description, flags: s.flags, canReadAll: s.can_read_all, canCreateAll: s.can_create_all, canUpdateAll: s.can_update_all, canSoftDeleteAll: s.can_soft_delete_all, canDestroyAll: s.can_destroy_all });
const COLS: Record<string, string> = { label: 'label', description: 'description', flags: 'flags', canReadAll: 'can_read_all', canCreateAll: 'can_create_all', canUpdateAll: 'can_update_all', canSoftDeleteAll: 'can_soft_delete_all', canDestroyAll: 'can_destroy_all' };

/** What a member's permission sets add on top of their role. Permission sets only ever grant (never revoke). */
export type SetGrants = {
  flags: string[];
  all: { read: boolean; create: boolean; update: boolean; softDelete: boolean; destroy: boolean };
  objects: { objectId: string; canRead: boolean | null; canCreate: boolean | null; canUpdate: boolean | null; canSoftDelete: boolean | null; canDestroy: boolean | null }[];
};

@Injectable()
export class PermissionSetsService {
  constructor(private readonly db: DbService) {}

  /** Each set with the object grants it carries and how many members hold it (additive over the plain row). */
  async list(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const sets = await rows<SetRow>(tx, sql`select * from permission_set order by label`);
      const grants = await rows<{ permission_set_id: string; object_id: string; can_read: boolean | null; can_create: boolean | null; can_update: boolean | null; can_soft_delete: boolean | null; can_destroy: boolean | null }>(
        tx, sql`select permission_set_id, object_id, can_read, can_create, can_update, can_soft_delete, can_destroy from permission_set_object`);
      const counts = await rows<{ permission_set_id: string; n: string }>(tx, sql`select permission_set_id, count(*)::text as n from permission_set_assignment group by permission_set_id`);
      return sets.map((s) => ({
        ...present(s),
        objectPermissions: grants.filter((g) => g.permission_set_id === s.id).map((g) => ({ objectId: g.object_id, canRead: g.can_read, canCreate: g.can_create, canUpdate: g.can_update, canSoftDelete: g.can_soft_delete, canDestroy: g.can_destroy })),
        memberCount: Number(counts.find((c) => c.permission_set_id === s.id)?.n ?? 0),
      }));
    });
  }

  async create(ctx: RequestContext, input: unknown) {
    const p = this.parse(input);
    if (!p.label) throw badRequest('Label is required', [{ field: 'label', message: 'Required' }]);
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<SetRow>(
        tx,
        sql`insert into permission_set (tenant_id, label, description, flags, can_read_all, can_create_all, can_update_all, can_soft_delete_all, can_destroy_all)
          values (${ctx.tenantId}, ${p.label}, ${p.description ?? null}, ${`{${(p.flags ?? []).join(',')}}`}::text[], ${p.canReadAll ?? false}, ${p.canCreateAll ?? false}, ${p.canUpdateAll ?? false}, ${p.canSoftDeleteAll ?? false}, ${p.canDestroyAll ?? false}) returning *`,
      ).catch((e: { cause?: { code?: string } }) => {
        if (e?.cause?.code === '23505') throw badRequest('A permission set with that name exists', [{ field: 'label', message: 'Duplicate' }]);
        throw e;
      });
      await emitEvent(tx, ctx, 'permission_set.created', { label: p.label }, r!.id);
      return present(r!);
    });
  }

  async update(ctx: RequestContext, id: string, input: unknown) {
    const p = this.parse(input);
    return this.db.withTenantTx(ctx, async (tx) => {
      const sets = Object.entries(p).map(([k, v]) => (k === 'flags' ? sql`flags = ${`{${(v as string[]).join(',')}}`}::text[]` : sql`${sql.raw(COLS[k]!)} = ${v}`));
      if (sets.length) {
        const r = await row(tx, sql`update permission_set set ${sql.join(sets, sql`, `)}, updated_at = now() where id = ${id} returning id`);
        if (!r) throw notFound('Permission set');
      }
      const s = await row<SetRow>(tx, sql`select * from permission_set where id = ${id}`);
      if (!s) throw notFound('Permission set');
      return present(s);
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`delete from permission_set where id = ${id} returning id`);
      if (!r) throw notFound('Permission set');
    });
  }

  async setObjects(ctx: RequestContext, id: string, input: unknown): Promise<void> {
    const list = ObjectPermissionInput.safeParse(input);
    if (!list.success) throw badRequest('Invalid object permissions', list.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    await this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 as x from permission_set where id = ${id}`))) throw notFound('Permission set');
      await tx.execute(sql`delete from permission_set_object where permission_set_id = ${id}`);
      for (const o of list.data) {
        await tx.execute(sql`insert into permission_set_object (tenant_id, permission_set_id, object_id, can_read, can_create, can_update, can_soft_delete, can_destroy)
          values (${ctx.tenantId}, ${id}, ${o.objectId}, ${o.canRead}, ${o.canCreate}, ${o.canUpdate}, ${o.canSoftDelete}, ${o.canDestroy})`);
      }
    });
  }

  /** For the core PermissionService: the extra grants a member holds through permission sets. */
  async grantsFor(tx: Tx, memberId: string): Promise<SetGrants> {
    const sets = await rows<SetRow>(tx, sql`select s.* from permission_set s join permission_set_assignment a on a.permission_set_id = s.id where a.member_id = ${memberId}`);
    const objects = await rows<SetGrants['objects'][number] & { object_id: string; can_read: boolean | null; can_create: boolean | null; can_update: boolean | null; can_soft_delete: boolean | null; can_destroy: boolean | null }>(
      tx,
      sql`select o.object_id, o.can_read, o.can_create, o.can_update, o.can_soft_delete, o.can_destroy from permission_set_object o join permission_set_assignment a on a.permission_set_id = o.permission_set_id where a.member_id = ${memberId}`,
    );
    const known = new Set<string>(ALL_PERMISSION_FLAGS);
    return {
      flags: [...new Set(sets.flatMap((s) => s.flags))].filter((f) => known.has(f)),
      all: {
        read: sets.some((s) => s.can_read_all), create: sets.some((s) => s.can_create_all), update: sets.some((s) => s.can_update_all),
        softDelete: sets.some((s) => s.can_soft_delete_all), destroy: sets.some((s) => s.can_destroy_all),
      },
      objects: objects.map((o) => ({ objectId: o.object_id, canRead: o.can_read, canCreate: o.can_create, canUpdate: o.can_update, canSoftDelete: o.can_soft_delete, canDestroy: o.can_destroy })),
    };
  }

  private parse(input: unknown) {
    const r = PermissionSetInput.safeParse(input);
    if (!r.success) throw badRequest('Invalid permission set', r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const unknown = (r.data.flags ?? []).filter((f) => !(ALL_PERMISSION_FLAGS as string[]).includes(f));
    if (unknown.length) throw badRequest(`Unknown flags: ${unknown.join(', ')}`, [{ field: 'flags', message: 'Unknown flag' }]);
    return r.data;
  }
}
