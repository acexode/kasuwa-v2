import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest, notFound } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { WALLBOARD_SOURCES, type WallboardSnapshot, type WallboardSource } from './sources';

type BoardRow = { id: string; programme_id: string | null; name: string; source: string; campaign: string | null; widgets: string[]; sla_seconds: number; refresh_seconds: number };

export const WIDGETS = ['waiting', 'asa', 'aht', 'sla', 'abandon', 'agents'] as const;
export type BoardInput = { name: string; source?: string; campaign?: string | null; programmeId?: string | null; widgets?: string[]; slaSeconds?: number; refreshSeconds?: number };

const view = (r: BoardRow) => ({ id: r.id, name: r.name, source: r.source, campaign: r.campaign, programmeId: r.programme_id, widgets: r.widgets, slaSeconds: r.sla_seconds, refreshSeconds: r.refresh_seconds });

@Injectable()
export class WallboardsService {
  constructor(
    private readonly db: DbService,
    private readonly permissions: PermissionService,
    @Inject(WALLBOARD_SOURCES) private readonly sources: Map<string, WallboardSource>,
  ) {}

  private check(input: Partial<BoardInput>): void {
    if (input.source && !this.sources.has(input.source)) throw badRequest(`Unknown wallboard source "${input.source}"`);
    const bad = input.widgets?.find((w) => !(WIDGETS as readonly string[]).includes(w));
    if (bad) throw badRequest(`Unknown widget "${bad}"`);
  }

  async list(ctx: RequestContext) {
    return (await this.db.withTenantTx(ctx, (tx) => rows<BoardRow>(tx, sql`select * from wallboard order by name`))).map(view);
  }

  async get(ctx: RequestContext, id: string) {
    const r = await this.db.withTenantTx(ctx, (tx) => row<BoardRow>(tx, sql`select * from wallboard where id = ${id}`));
    if (!r) throw notFound('Wallboard not found');
    return view(r);
  }

  async create(ctx: RequestContext, input: BoardInput) {
    this.permissions.assertFlag(ctx, PermissionFlag.TELEPHONY_ADMIN);
    this.check(input);
    const r = await this.db.withTenantTx(ctx, (tx) => row<BoardRow>(tx, sql`insert into wallboard (tenant_id, programme_id, name, source, campaign, widgets, sla_seconds, refresh_seconds)
      values (${ctx.tenantId}, ${input.programmeId ?? null}, ${input.name}, ${input.source ?? 'computed'}, ${input.campaign ?? null}, ${JSON.stringify(input.widgets ?? WIDGETS)}::jsonb, ${input.slaSeconds ?? 20}, ${input.refreshSeconds ?? 5}) returning *`));
    return view(r!);
  }

  async update(ctx: RequestContext, id: string, patch: Partial<BoardInput>) {
    this.permissions.assertFlag(ctx, PermissionFlag.TELEPHONY_ADMIN);
    this.check(patch);
    const r = await this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<BoardRow>(tx, sql`select * from wallboard where id = ${id} for update`);
      if (!cur) throw notFound('Wallboard not found');
      return row<BoardRow>(tx, sql`update wallboard set name = ${patch.name ?? cur.name}, source = ${patch.source ?? cur.source}, campaign = ${patch.campaign === undefined ? cur.campaign : patch.campaign},
        programme_id = ${patch.programmeId === undefined ? cur.programme_id : patch.programmeId}, widgets = ${JSON.stringify(patch.widgets ?? cur.widgets)}::jsonb,
        sla_seconds = ${patch.slaSeconds ?? cur.sla_seconds}, refresh_seconds = ${patch.refreshSeconds ?? cur.refresh_seconds}, updated_at = now() where id = ${id} returning *`);
    });
    return view(r!);
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    this.permissions.assertFlag(ctx, PermissionFlag.TELEPHONY_ADMIN);
    if (!(await this.db.withTenantTx(ctx, (tx) => rows(tx, sql`delete from wallboard where id = ${id} returning id`))).length) throw notFound('Wallboard not found');
  }

  /** Runs as the viewer, so programme RLS limits both the call figures and the board itself. */
  async snapshot(ctx: RequestContext, id: string): Promise<WallboardSnapshot & { board: ReturnType<typeof view> }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const b = await row<BoardRow>(tx, sql`select * from wallboard where id = ${id}`);
      if (!b) throw notFound('Wallboard not found');
      const src = this.sources.get(b.source) ?? this.sources.get('computed')!;
      const snap = await src.snapshot(tx, { tenantId: ctx.tenantId, programmeId: b.programme_id, campaign: b.campaign, slaSeconds: b.sla_seconds });
      return { ...snap, board: view(b) };
    });
  }
}
