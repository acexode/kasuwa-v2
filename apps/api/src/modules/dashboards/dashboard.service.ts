import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';
import { AdvancedChartService, type AdvancedChartResponse } from './advanced-chart.service';
import { ChartService, mergeFilters, type ChartResponse } from './chart.service';
import {
  ChartRequestSchema, CreateDashboardSchema, CreateWidgetSchema, LayoutSchema, UpdateDashboardSchema, UpdateWidgetSchema,
  type DashboardFilter,
} from './dashboard.schemas';

export type WidgetRow = { id: string; dashboardId: string; type: string; title: string | null; grid: Record<string, number>; config: Record<string, unknown> };
export type DashboardRow = {
  id: string; title: string; layout: Record<string, unknown>; filters: DashboardFilter[]; ownerMemberId: string | null;
  createdAt: string; updatedAt: string; widgets?: WidgetRow[];
};

export type TableWidgetData = { type: 'TABLE'; object: string; columns: string[]; rows: Record<string, unknown>[] };

const DASH = sql`id, title, layout, filters, owner_member_id as "ownerMemberId", created_at as "createdAt", updated_at as "updatedAt"`;
const WIDGET = sql`id, dashboard_id as "dashboardId", type, title, grid, config`;
const json = (v: unknown) => JSON.stringify(v);

@Injectable()
export class DashboardService {
  constructor(
    private readonly db: DbService,
    private readonly charts: ChartService,
    private readonly advanced: AdvancedChartService,
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
  ) {}

  private canEdit(d: Pick<DashboardRow, 'ownerMemberId'>, ctx: RequestContext): boolean {
    return !d.ownerMemberId || d.ownerMemberId === ctx.memberId || ctx.permissionFlags.has('VIEWS');
  }

  private async load(tx: Tx, id: string, withWidgets = true): Promise<DashboardRow> {
    const d = await row<DashboardRow>(tx, sql`select ${DASH} from dashboard where id = ${id}`);
    if (!d) throw new NotFoundException('Dashboard not found');
    if (withWidgets) d.widgets = await rows<WidgetRow>(tx, sql`select ${WIDGET} from dashboard_widget where dashboard_id = ${id} order by (grid->>'y')::int, (grid->>'x')::int, created_at`);
    return d;
  }

  list(ctx: RequestContext): Promise<DashboardRow[]> {
    return this.db.withTenantTx(ctx, (tx) => rows<DashboardRow>(tx, sql`select ${DASH} from dashboard order by title`));
  }

  get(ctx: RequestContext, id: string): Promise<DashboardRow> {
    return this.db.withTenantTx(ctx, (tx) => this.load(tx, id));
  }

  async create(ctx: RequestContext, input: z.infer<typeof CreateDashboardSchema>): Promise<DashboardRow> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const d = await row<{ id: string }>(
        tx,
        sql`insert into dashboard (tenant_id, title, layout, filters, owner_member_id)
          values (${ctx.tenantId}, ${input.title}, ${json(input.layout)}::jsonb, ${json(input.filters)}::jsonb, ${ctx.memberId}) returning id`,
      );
      for (const w of input.widgets ?? []) await this.insertWidget(tx, ctx, d!.id, w);
      return this.load(tx, d!.id);
    });
  }

  async update(ctx: RequestContext, id: string, input: z.infer<typeof UpdateDashboardSchema>): Promise<DashboardRow> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.load(tx, id, false);
      if (!this.canEdit(cur, ctx)) throw new ForbiddenException('You cannot edit this dashboard');
      const n = { ...cur, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
      await tx.execute(sql`update dashboard set title = ${n.title}, layout = ${json(n.layout)}::jsonb, filters = ${json(n.filters)}::jsonb, updated_at = now() where id = ${id}`);
      return this.load(tx, id);
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.load(tx, id, false);
      if (!this.canEdit(cur, ctx)) throw new ForbiddenException('You cannot delete this dashboard');
      await tx.execute(sql`delete from dashboard where id = ${id}`);
    });
  }

  async duplicate(ctx: RequestContext, id: string): Promise<DashboardRow> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.load(tx, id);
      const d = await row<{ id: string }>(
        tx,
        sql`insert into dashboard (tenant_id, title, layout, filters, owner_member_id)
          values (${ctx.tenantId}, ${cur.title + ' (copy)'}, ${json(cur.layout)}::jsonb, ${json(cur.filters)}::jsonb, ${ctx.memberId}) returning id`,
      );
      for (const w of cur.widgets ?? []) await this.insertWidget(tx, ctx, d!.id, { type: w.type as never, title: w.title, grid: w.grid as never, config: w.config as never });
      return this.load(tx, d!.id);
    });
  }

  private async insertWidget(tx: Tx, ctx: RequestContext, dashboardId: string, w: z.infer<typeof CreateWidgetSchema>): Promise<string> {
    const r = await row<{ id: string }>(
      tx,
      sql`insert into dashboard_widget (tenant_id, dashboard_id, type, title, grid, config)
        values (${ctx.tenantId}, ${dashboardId}, ${w.type}, ${w.title ?? null}, ${json(w.grid)}::jsonb, ${json(w.config)}::jsonb) returning id`,
    );
    return r!.id;
  }

  async addWidget(ctx: RequestContext, dashboardId: string, input: z.infer<typeof CreateWidgetSchema>): Promise<WidgetRow> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const d = await this.load(tx, dashboardId, false);
      if (!this.canEdit(d, ctx)) throw new ForbiddenException('You cannot edit this dashboard');
      const id = await this.insertWidget(tx, ctx, dashboardId, input);
      return (await row<WidgetRow>(tx, sql`select ${WIDGET} from dashboard_widget where id = ${id}`))!;
    });
  }

  async updateWidget(ctx: RequestContext, widgetId: string, input: z.infer<typeof UpdateWidgetSchema>): Promise<WidgetRow> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const w = await row<WidgetRow>(tx, sql`select ${WIDGET} from dashboard_widget where id = ${widgetId}`);
      if (!w) throw new NotFoundException('Widget not found');
      const d = await this.load(tx, w.dashboardId, false);
      if (!this.canEdit(d, ctx)) throw new ForbiddenException('You cannot edit this dashboard');
      const n = { ...w, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
      await tx.execute(sql`update dashboard_widget set type = ${n.type}, title = ${n.title ?? null}, grid = ${json(n.grid)}::jsonb, config = ${json(n.config)}::jsonb, updated_at = now() where id = ${widgetId}`);
      return (await row<WidgetRow>(tx, sql`select ${WIDGET} from dashboard_widget where id = ${widgetId}`))!;
    });
  }

  async removeWidget(ctx: RequestContext, widgetId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const w = await row<WidgetRow>(tx, sql`select ${WIDGET} from dashboard_widget where id = ${widgetId}`);
      if (!w) throw new NotFoundException('Widget not found');
      const d = await this.load(tx, w.dashboardId, false);
      if (!this.canEdit(d, ctx)) throw new ForbiddenException('You cannot edit this dashboard');
      await tx.execute(sql`delete from dashboard_widget where id = ${widgetId}`);
    });
  }

  /** Saves drag/resize results for many widgets in one call. */
  async saveLayout(ctx: RequestContext, dashboardId: string, input: z.infer<typeof LayoutSchema>): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const d = await this.load(tx, dashboardId, false);
      if (!this.canEdit(d, ctx)) throw new ForbiddenException('You cannot edit this dashboard');
      for (const it of input.items) {
        await tx.execute(sql`update dashboard_widget set grid = ${json(it.grid)}::jsonb, updated_at = now() where id = ${it.id} and dashboard_id = ${dashboardId}`);
      }
    });
  }

  /** Data for one widget, with the dashboard's own filters (or caller-provided overrides) applied. */
  async widgetData(ctx: RequestContext, widgetId: string, overrideFilters?: DashboardFilter[]): Promise<ChartResponse | TableWidgetData | AdvancedChartResponse> {
    const { widget, filters } = await this.db.withTenantTx(ctx, async (tx) => {
      const w = await row<WidgetRow>(tx, sql`select ${WIDGET} from dashboard_widget where id = ${widgetId}`);
      if (!w) throw new NotFoundException('Widget not found');
      const d = await this.load(tx, w.dashboardId, false);
      return { widget: w, filters: d.filters };
    });
    const cfg = widget.config as { object?: string };
    if (!cfg.object) throw new NotFoundException('This widget has no data source');
    if (widget.type === 'TABLE') {
      const c = widget.config as { columns?: string[]; sort?: { field: string; dir: 'asc' | 'desc' }[]; limit?: number; filter?: Filter };
      const page = await this.gateway.query(ctx, cfg.object, { filter: mergeFilters(c.filter, cfg.object, overrideFilters ?? filters), sort: c.sort, limit: c.limit ?? 10 });
      return { type: 'TABLE', object: cfg.object, columns: c.columns ?? [], rows: page.rows };
    }
    const isAdvanced = ['GAUGE', 'HEATMAP', 'COHORT'].includes(widget.type) || (widget.type === 'FUNNEL' && (widget.config as { advanced?: boolean }).advanced === true);
    if (isAdvanced) return this.advanced.run(ctx, this.advanced.parse(widget.type, { ...widget.config, object: cfg.object }), overrideFilters ?? filters);
    const req = ChartRequestSchema.parse({ ...widget.config, object: cfg.object });
    return this.charts.run(ctx, req, overrideFilters ?? filters);
  }
}
