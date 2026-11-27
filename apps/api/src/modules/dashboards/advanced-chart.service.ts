import { Inject, Injectable } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { badRequest } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';
import {
  AdvancedChartSchema, computeCohort, computeFunnel, computeGauge, computeHeatmap,
  type AdvancedChartSpec, type CohortResult, type FunnelResult, type GaugeResult, type HeatmapResult,
} from './advanced-charts';
import { MAX_CHART_ROWS, mergeFilters } from './chart.service';
import type { DashboardFilter } from './dashboard.schemas';

export type AdvancedChartResponse = (GaugeResult | HeatmapResult | CohortResult | FunnelResult) & { meta: { object: string; totalRows: number; truncated: boolean } };
const LOST = /lost|loss|reject|disqual|cancel/i;

@Injectable()
export class AdvancedChartService {
  constructor(@Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway) {}

  /** `config` of a widget (or a request body) to a typed spec; the widget type supplies the kind. */
  parse(kind: string, config: unknown): AdvancedChartSpec {
    const r = AdvancedChartSchema.safeParse({ ...(config as object), kind });
    if (!r.success) throw badRequest('Invalid chart configuration', r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    return r.data;
  }

  async run(ctx: RequestContext, spec: AdvancedChartSpec, dashFilters: DashboardFilter[] = []): Promise<AdvancedChartResponse> {
    const obj = await this.gateway.getObject(ctx, spec.object);
    const filter = mergeFilters(spec.filter as Filter | undefined, spec.object, dashFilters);
    const rows: unknown[] = [];
    let truncated = false;
    outer: for await (const page of iterateRecords(this.gateway, ctx, obj.apiName, { filter })) {
      for (const r of page) {
        if (rows.length >= MAX_CHART_ROWS) { truncated = true; break outer; }
        rows.push(r);
      }
    }
    const meta = { object: obj.apiName, totalRows: rows.length, truncated };
    switch (spec.kind) {
      case 'GAUGE': return { ...computeGauge(rows, spec), meta };
      case 'HEATMAP': return { ...computeHeatmap(rows, spec, ctx.timeZone), meta };
      case 'COHORT': return { ...computeCohort(rows, spec, new Date(), ctx.timeZone), meta };
      case 'FUNNEL': {
        const field = obj.fields.find((f) => f.apiName === spec.stageField);
        if (!field) throw badRequest(`Unknown stage field "${spec.stageField}"`);
        const options = field.options ?? [];
        const stages = spec.stages ?? options.map((o) => o.value).filter((v) => !LOST.test(v));
        if (stages.length < 2) throw badRequest('A funnel needs at least two stages');
        return { ...computeFunnel(rows, spec, stages, new Map(options.map((o) => [o.value, o.label]))), meta };
      }
    }
  }
}
