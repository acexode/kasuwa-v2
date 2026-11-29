'use client';

import { Surface } from '@/features/relay/relay-ui';

type Trend = { weeks: number; currentWeek: number; closed: number[]; daysLeft: number };
type Labels = { plan: string; closed: string; today: string; week: (n: number) => string };

const X0 = 44;
const X1 = 830;
const BASE = 196;
const TOP = 30.5;

/** Smallest "nice" gridline step that keeps the axis to about three lines. */
export function niceStep(max: number): number {
  const unit = 10 ** Math.floor(Math.log10(Math.max(max, 1)));
  for (const m of [0.5, 1, 2, 2.5, 5, 10, 20, 50]) if (max / (m * unit) <= 3) return m * unit;
  return unit * 100;
}

/** Cumulative closed won against an even plan (quota spread over the weeks of the period). Pure SVG, tokens only. */
export function ForecastChart({ title, note, quotaMinor, trend, fmtInt, labels }: { title: string; note: string; quotaMinor: number; trend: Trend | undefined; fmtInt: (minor: number) => string; labels: Labels }) {
  const n = trend?.currentWeek ?? 0;
  const weeks = trend?.weeks ?? 13;
  const closed = trend?.closed ?? [];
  const planAt = (k: number) => (quotaMinor * k) / weeks;
  const planEnd = planAt(n);
  const closedEnd = closed.at(-1) ?? 0;
  const max = Math.max(planEnd, closedEnd, 1);
  const y = (v: number) => BASE - (v / max) * (BASE - TOP);
  const x = (i: number) => (n <= 1 ? X0 : X0 + (i * (X1 - X0)) / (n - 1));
  const step = niceStep(max / 100 / 1_000_000) * 100 * 1_000_000;
  const ticks: number[] = [];
  for (let v = 0; v <= max; v += step) ticks.push(v);
  const tickText = fmtInt;
  const pts = (vals: number[]) => vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const planVals = Array.from({ length: n }, (_, i) => planAt(i + 1));
  const xLabels = [{ i: 0, t: labels.week(1) }, ...[4, 8].filter((w) => w < n - 1).map((w) => ({ i: w - 1, t: labels.week(w) })), ...(n > 1 ? [{ i: n - 1, t: labels.today }] : [])];
  // Keep the two end labels readable when the lines finish close together: the higher line's label goes above, the other below.
  const crowded = Math.abs(y(planEnd) - y(closedEnd)) < 16;
  const planLabelY = crowded && planEnd >= closedEnd ? y(planEnd) - 8 : crowded ? y(planEnd) + 16 : y(planEnd) + 4;
  const closedLabelY = crowded && closedEnd > planEnd ? y(closedEnd) - 10 : crowded ? y(closedEnd) + 14 : y(closedEnd) - 6;
  const txt = { fontFamily: 'var(--k-font-sans)', fontVariantNumeric: 'tabular-nums' } as const;

  return (
    <Surface className="flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-lg font-semibold">{title}</span>
        <span className="text-[13px] text-slate">{note}</span>
      </div>
      <svg className="block" width="100%" height="220" viewBox="0 0 900 220" preserveAspectRatio="xMinYMin meet" role="img" aria-label={title}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={X0} x2={X1} y1={y(v)} y2={y(v)} stroke="var(--k-chart-grid)" strokeWidth="1" />
            <text x={X0 - 6} y={y(v) + 4} textAnchor="end" fontSize="10.5" fill="var(--k-slate)" style={txt}>{tickText(v)}</text>
          </g>
        ))}
        {xLabels.map((l) => <text key={l.t} x={x(l.i)} y={214} textAnchor="middle" fontSize="10.5" fill="var(--k-slate)" style={txt}>{l.t}</text>)}
        {n > 0 && (
          <>
            <polyline points={pts(planVals)} fill="none" stroke="var(--k-slate)" strokeWidth="1.5" strokeDasharray="5 4" />
            <text x={X1 + 6} y={planLabelY} fontSize="11" fill="var(--k-slate-strong)" style={txt}>{labels.plan} {tickText(planEnd)}</text>
            <polygon points={`${x(0).toFixed(1)},${BASE} ${pts(closed)} ${x(closed.length - 1).toFixed(1)},${BASE}`} fill="var(--k-chart-1)" opacity="0.1" />
            <polyline points={pts(closed)} fill="none" stroke="var(--k-chart-1)" strokeWidth="2" strokeLinejoin="round" />
            <circle cx={x(closed.length - 1)} cy={y(closedEnd)} r="4" fill="var(--k-chart-1)" stroke="var(--k-chart-ring)" strokeWidth="2" />
            <text x={X1 + 8} y={closedLabelY} fontSize="11.5" fontWeight="600" fill="var(--k-ink)" style={txt}>{labels.closed} {tickText(closedEnd)}</text>
          </>
        )}
      </svg>
    </Surface>
  );
}
