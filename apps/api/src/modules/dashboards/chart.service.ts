import { Inject, Injectable } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { badRequest } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, RECORDS_GATEWAY, type FieldMeta, type ObjectMeta, type RecordsGateway } from '../common/records-gateway';
import { computeChart, type ChartResult, type ChartSpec } from './aggregate';
import type { ChartRequest, DashboardFilter } from './dashboard.schemas';

/** Rows scanned per chart. Beyond this the result is flagged `truncated` rather than timing out. */
export const MAX_CHART_ROWS = 100_000;

export type ChartResponse = ChartResult & {
  meta: { object: string; valueType: 'NUMBER' | 'CURRENCY' | 'PERCENT'; currencyCode?: string; totalRows: number; truncated: boolean };
};

/** AND-combines the widget filter with the dashboard-wide filters that target the same object. */
export function mergeFilters(widget: Filter | undefined, object: string, dash: DashboardFilter[] = []): Filter | undefined {
  const extra = dash.filter((f) => f.object === object).map((f) => ({ [f.field]: f.condition }) as Filter);
  const parts = [widget, ...extra].filter((f): f is Filter => !!f && Object.keys(f).length > 0);
  if (!parts.length) return undefined;
  return parts.length === 1 ? parts[0] : ({ and: parts } as Filter);
}

const PERCENT_OPS = new Set(['percentEmpty', 'percentNotEmpty']);

@Injectable()
export class ChartService {
  constructor(@Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway) {}

  private field(obj: ObjectMeta, path: string, what: string): FieldMeta {
    const f = obj.fields.find((x) => x.apiName === path.split('.')[0]);
    if (!f) throw badRequest(`Unknown ${what} field "${path}"`, [{ field: what, message: 'Unknown field' }]);
    return f;
  }

  async run(ctx: RequestContext, req: ChartRequest, dashFilters: DashboardFilter[] = []): Promise<ChartResponse> {
    const obj = await this.gateway.getObject(ctx, req.object);
    const spec: ChartSpec = {
      aggregate: req.aggregate, groupBy: req.groupBy, secondaryGroupBy: req.secondaryGroupBy, cumulative: req.cumulative,
      omitNull: req.omitNull, sort: req.sort, limit: req.limit, tz: ctx.timeZone,
    };
    const aggField = req.aggregate.field ? this.field(obj, req.aggregate.field, 'aggregate') : undefined;
    const groupField = req.groupBy ? this.field(obj, req.groupBy.field, 'groupBy') : undefined;
    if (req.secondaryGroupBy) this.field(obj, req.secondaryGroupBy.field, 'secondaryGroupBy');
    const numericOk = !!aggField && (['NUMBER', 'NUMERIC', 'CURRENCY', 'RATING'].includes(aggField.type) || req.aggregate.field!.includes('.'));
    if (['sum', 'avg'].includes(req.aggregate.op) && !numericOk) {
      throw badRequest(`"${req.aggregate.op}" needs a numeric field`, [{ field: 'aggregate', message: 'Not numeric' }]);
    }
    if (groupField?.type === 'SELECT' && groupField.options?.length) {
      spec.optionOrder = groupField.options.map((o) => o.value);
      spec.sort ??= 'position';
    }

    const rows: unknown[] = [];
    let truncated = false;
    const filter = mergeFilters(req.filter as Filter | undefined, req.object, dashFilters);
    outer: for await (const page of iterateRecords(this.gateway, ctx, obj.apiName, { filter })) {
      for (const r of page) {
        if (rows.length >= MAX_CHART_ROWS) { truncated = true; break outer; }
        rows.push(r);
      }
    }
    const res = computeChart(rows, spec);
    if (groupField?.type === 'SELECT' && groupField.options) {
      const label = new Map(groupField.options.map((o) => [o.value, o.label]));
      for (const p of res.points) p.label = label.get(p.key) ?? p.label;
    }
    const money = aggField?.type === 'CURRENCY' || req.aggregate.field?.endsWith('.amountMinor') === true;
    return {
      ...res,
      meta: {
        object: obj.apiName,
        valueType: PERCENT_OPS.has(req.aggregate.op) ? 'PERCENT' : money && !['count', 'countUnique'].includes(req.aggregate.op) ? 'CURRENCY' : 'NUMBER',
        totalRows: rows.length,
        truncated,
      },
    };
  }
}
