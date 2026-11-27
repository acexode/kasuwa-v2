import { describe, expect, it } from 'vitest';
import { computeCohort, computeFunnel, computeGauge, computeHeatmap, CohortSpec, FunnelSpec, GaugeSpec, HeatmapSpec } from './advanced-charts';
import { applyJoin, duplicateAliases, JoinedReportDefSchema, leftKeys } from './joined-report.logic';
import { runReport } from './report-engine';

describe('gauge', () => {
  const spec = GaugeSpec.parse({ kind: 'GAUGE', object: 'opportunity', aggregate: { op: 'sum', field: 'amount.amountMinor' }, target: 1000 });
  it('compares an aggregate with its target and bands the result', () => {
    const rows = (n: number) => [{ amount: { amountMinor: n } }];
    expect(computeGauge(rows(950), spec)).toMatchObject({ value: 950, pct: 95, band: 'good' });
    expect(computeGauge(rows(600), spec).band).toBe('warn');
    expect(computeGauge(rows(100), spec).band).toBe('bad');
    expect(computeGauge([], spec)).toMatchObject({ value: 0, pct: 0 });
  });
});

describe('heatmap', () => {
  it('builds a labelled matrix with colour scale bounds and empty cells as null', () => {
    const spec = HeatmapSpec.parse({ kind: 'HEATMAP', object: 'x', x: { field: 'stage' }, y: { field: 'region' }, aggregate: { op: 'count' } });
    const rows = [{ stage: 'A', region: 'N' }, { stage: 'A', region: 'N' }, { stage: 'B', region: 'S' }];
    const r = computeHeatmap(rows, spec);
    expect(r.xLabels).toEqual(['A', 'B']);
    expect(r.yLabels).toEqual(['N', 'S']);
    expect(r.cells).toEqual([[2, null], [null, 1]]);
    expect([r.min, r.max]).toEqual([1, 2]);
  });

  it('buckets dates by granularity', () => {
    const spec = HeatmapSpec.parse({ kind: 'HEATMAP', object: 'x', x: { field: 'at', granularity: 'dayOfWeek' }, y: { field: 'team' }, aggregate: { op: 'count' } });
    const r = computeHeatmap([{ at: '2026-11-23T10:00:00Z', team: 'a' }, { at: '2026-11-24T10:00:00Z', team: 'a' }], spec);
    expect(r.xLabels).toEqual(['Monday', 'Tuesday']);
  });
});

describe('cohort', () => {
  it('reports cumulative conversion per cohort and hides offsets beyond the data', () => {
    const spec = CohortSpec.parse({ kind: 'COHORT', object: 'lead', eventField: 'convertedAt', maxOffsets: 3 });
    const rows = [
      { createdAt: '2026-09-05', convertedAt: '2026-09-20' },
      { createdAt: '2026-09-10', convertedAt: '2026-10-15' },
      { createdAt: '2026-09-12', convertedAt: null },
      { createdAt: '2026-09-15', convertedAt: null },
      { createdAt: '2026-11-03', convertedAt: null },
    ];
    const r = computeCohort(rows, spec, new Date('2026-11-27T00:00:00Z'));
    const sep = r.cohorts.find((c) => c.key === '2026-09')!;
    expect(sep.size).toBe(4);
    expect(sep.retention).toEqual([25, 50, 50, null]);
    const nov = r.cohorts.find((c) => c.key === '2026-11')!;
    expect(nov.retention).toEqual([0, null, null, null]);
  });
});

describe('funnel', () => {
  it('counts each step as records that reached it or went further', () => {
    const spec = FunnelSpec.parse({ kind: 'FUNNEL', object: 'o' });
    const rows = [{ stage: 'A' }, { stage: 'A' }, { stage: 'B' }, { stage: 'B' }, { stage: 'C' }, { stage: 'IGNORED' }];
    const r = computeFunnel(rows, spec, ['A', 'B', 'C']);
    expect(r.steps.map((s) => s.value)).toEqual([5, 3, 1]);
    expect(r.steps.map((s) => s.pctOfTop)).toEqual([100, 60, 20]);
    expect(r.steps[1]!.pctOfPrevious).toBe(60);
    expect(r.steps[0]!.pctOfPrevious).toBeNull();
  });
});

describe('joined reports', () => {
  const companies = [{ id: 'c1', name: 'Acme', address: { state: 'Lagos' } }, { id: 'c2', name: 'Beta', address: { state: 'FCT' } }, { id: 'c3', name: 'Lonely', address: null }];
  const opps = [{ id: 'o1', companyId: 'c1', amount: { amountMinor: 100 } }, { id: 'o2', companyId: 'c1', amount: { amountMinor: 50 } }, { id: 'o3', companyId: 'c2', amount: { amountMinor: 70 } }];

  it('validates the definition shape', () => {
    const ok = JoinedReportDefSchema.safeParse({ primary: { object: 'company' }, joins: [{ alias: 'opps', object: 'opportunity', left: 'id', right: 'companyId' }] });
    expect(ok.success).toBe(true);
    expect(JoinedReportDefSchema.safeParse({ primary: { object: 'company' }, joins: Array(4).fill({ alias: 'a', object: 'b', left: 'id' }) }).success).toBe(false);
    expect(JoinedReportDefSchema.safeParse({ primary: { object: 'company; drop' } }).success).toBe(false);
    expect(duplicateAliases(JoinedReportDefSchema.parse({ primary: { object: 'company' }, joins: [{ alias: 'a', object: 'x', left: 'id' }, { alias: 'a', object: 'y', left: 'id' }] }))).toEqual(['a']);
  });

  it('collects distinct left keys and joins one-to-many with LEFT and INNER semantics', () => {
    expect(leftKeys(companies, 'id')).toEqual(['c1', 'c2', 'c3']);
    const left = applyJoin(companies, opps, { alias: 'opps', left: 'id', right: 'companyId', kind: 'LEFT' });
    expect(left).toHaveLength(4); // c1 twice, c2, c3 unmatched
    expect(left.find((r) => r.id === 'c3')!.opps).toBeNull();
    const inner = applyJoin(companies, opps, { alias: 'opps', left: 'id', right: 'companyId', kind: 'INNER' });
    expect(inner.map((r) => r.id)).toEqual(['c1', 'c1', 'c2']);
  });

  it('joins many-to-one and chains on an earlier alias', () => {
    const joined = applyJoin(opps, companies, { alias: 'company', left: 'companyId', right: 'id', kind: 'INNER' });
    expect(joined.map((r) => (r.company as { name: string }).name)).toEqual(['Acme', 'Acme', 'Beta']);
    const owners = [{ id: 'u1', name: 'Ada' }];
    const chained = applyJoin([{ id: 'o', company: { id: 'c1', ownerId: 'u1' } }], owners, { alias: 'owner', left: 'company.ownerId', right: 'id', kind: 'LEFT' });
    expect((chained[0]!.owner as { name: string }).name).toBe('Ada');
  });

  it('runs the existing report engine over joined rows (cross-object grouping and aggregates)', () => {
    const rows = applyJoin(opps, companies, { alias: 'company', left: 'companyId', right: 'id', kind: 'INNER' });
    const res = runReport(rows, { type: 'SUMMARY', columns: [], groupings: { rows: [{ field: 'company.address.state' }], columns: [] }, aggregates: [{ op: 'sum', field: 'amount.amountMinor' }] });
    if (res.type !== 'SUMMARY') throw new Error('expected summary');
    expect(Object.fromEntries(res.groups.map((g) => [g.labels[0], g.values[0]]))).toEqual({ FCT: 70, Lagos: 150 });
    expect(res.totals).toEqual([220]);
  });
});
