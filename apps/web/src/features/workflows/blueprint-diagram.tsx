'use client';

import { useMemo } from 'react';
import { tagClass, type TagColor } from '@kasuwa/ui';

export type Stage = { value: string; label: string; color?: string };
export type Edge = { from: string | null; to: string; label: string };

const PITCH = 130;
const CARD_W = 114;
const CARD_H = 64;
const LANE = 48;

/** Colour pill with a leading dot, as the stage pills in the designs. */
export function StagePill({ stage, className = '' }: { stage?: Stage; className?: string }) {
  const color = (stage?.color && stage.color in tagClass ? stage.color : 'gray') as TagColor;
  return (
    <span className={`inline-flex h-[22px] max-w-full items-center gap-[5px] rounded-tag px-[7px] text-[12.5px] font-semibold whitespace-nowrap ${tagClass[color]} ${className}`}>
      <span aria-hidden className="size-1.5 flex-none rounded-full bg-current opacity-70" />
      <span className="truncate">{stage?.label ?? ''}</span>
    </span>
  );
}

type Placed = { i: number; edge: Edge; index: number; lane: number; dir: 'fwd' | 'back' | 'any' };

/** Greedy lane choice: the first lane whose spans do not overlap this one (touching ends are fine). */
function assign(spans: { lo: number; hi: number; key: number }[]): Map<number, number> {
  const lanes: { lo: number; hi: number }[][] = [];
  const out = new Map<number, number>();
  for (const s of [...spans].sort((a, b) => a.hi - a.lo - (b.hi - b.lo))) {
    let l = 0;
    while (lanes[l]?.some((o) => s.lo < o.hi && o.lo < s.hi)) l++;
    (lanes[l] ??= []).push(s);
    out.set(s.key, l + 1);
  }
  return out;
}

/**
 * The board's allowed moves: stages in a row, forward moves routed over the top, moves back under the row,
 * and "from any stage" moves as a dashed bus along the bottom. Pure SVG, so it scales with its container.
 */
export function BlueprintDiagram({ stages, edges, selected, onSelect }: { stages: Stage[]; edges: Edge[]; selected: number | null; onSelect: (i: number) => void }) {
  const geo = useMemo(() => {
    const idx = new Map(stages.map((s, i) => [s.value, i]));
    const usable = edges.map((edge, index) => ({ edge, index, a: edge.from === null ? -1 : idx.get(edge.from) ?? -2, b: idx.get(edge.to) ?? -2 })).filter((e) => e.a !== -2 && e.b !== -2);
    const fwd = usable.filter((e) => e.a >= 0 && e.b > e.a);
    const back = usable.filter((e) => e.a >= 0 && e.b < e.a);
    const any = usable.filter((e) => e.a === -1);
    const fl = assign(fwd.map((e) => ({ lo: e.a, hi: e.b, key: e.index })));
    const bl = assign(back.map((e) => ({ lo: e.b, hi: e.a, key: e.index })));
    const T = Math.max(1, ...fl.values());
    const B = bl.size ? Math.max(...bl.values()) : 0;
    const cardTop = 40 + 40 + LANE * (T - 1);
    const cardBot = cardTop + CARD_H;
    const anyY = cardBot + 36 + LANE * B;
    const H = (any.length ? anyY : cardBot + 36 + LANE * Math.max(0, B - 1)) + 30;
    return { fwd, back, any, fl, bl, cardTop, cardBot, anyY, H };
  }, [stages, edges]);

  const n = Math.max(1, stages.length);
  const W = PITCH * (n - 1) + CARD_W;
  const cx = (i: number) => 56 + PITCH * i;
  const stroke = (sel: boolean) => ({ stroke: sel ? 'var(--k-ink)' : 'var(--k-text-disabled)', strokeWidth: sel ? 2 : 1.5 });
  const head = (x: number, y: number, up: boolean, sel: boolean) => <polyline points={`${x - 4},${y + (up ? 6 : -6)} ${x},${y} ${x + 4},${y + (up ? 6 : -6)}`} fill="none" {...stroke(sel)} />;
  const pill = (x: number, y: number, text: string, sel: boolean, i: number) => (
    <g key={`l${i}`} onClick={() => onSelect(i)} style={{ cursor: 'pointer' }}>
      <rect x={x - (text.length * 3.4 + 8)} y={y - 9} width={text.length * 6.8 + 16} height={18} rx={4} fill="var(--k-surface)" stroke={sel ? 'var(--k-ink)' : 'var(--k-ring-control)'} />
      <text x={x} y={y + 4} textAnchor="middle" fontSize={11.5} fill="var(--k-ink)" fontWeight={sel ? 600 : 500}>{text}</text>
    </g>
  );
  return (
    <svg viewBox={`0 0 ${W} ${geo.H}`} className="mx-auto block w-full" style={{ maxWidth: W }} role="img" aria-label="Blueprint stage moves">
      {geo.fwd.map((e) => {
        const y = geo.cardTop - 40 - LANE * ((geo.fl.get(e.index) ?? 1) - 1);
        const sel = selected === e.index;
        return (
          <g key={e.index} data-testid="diagram-edge" onClick={() => onSelect(e.index)} style={{ cursor: 'pointer' }}>
            <polyline points={`${cx(e.a)},${geo.cardTop} ${cx(e.a)},${y} ${cx(e.b)},${y} ${cx(e.b)},${geo.cardTop}`} fill="none" {...stroke(sel)} />
            {head(cx(e.b), geo.cardTop, false, sel)}
          </g>
        );
      })}
      {geo.back.map((e) => {
        const y = geo.cardBot + 36 + LANE * ((geo.bl.get(e.index) ?? 1) - 1);
        const sel = selected === e.index;
        return (
          <g key={e.index} data-testid="diagram-edge" onClick={() => onSelect(e.index)} style={{ cursor: 'pointer' }}>
            <polyline points={`${cx(e.a)},${geo.cardBot} ${cx(e.a)},${y} ${cx(e.b)},${y} ${cx(e.b)},${geo.cardBot}`} fill="none" {...stroke(sel)} />
            {head(cx(e.b), geo.cardBot, true, sel)}
          </g>
        );
      })}
      {geo.any.map((e) => {
        const sel = selected === e.index;
        const t = cx(e.b);
        const others = stages.map((_, i) => i).filter((i) => i !== e.b);
        const xs = [...others.map(cx), t];
        return (
          <g key={e.index} data-testid="diagram-edge" onClick={() => onSelect(e.index)} style={{ cursor: 'pointer' }}>
            {others.map((i) => <polyline key={i} points={`${cx(i)},${geo.cardBot} ${cx(i)},${geo.anyY}`} fill="none" strokeDasharray="4 4" {...stroke(sel)} />)}
            <polyline points={`${Math.min(...xs)},${geo.anyY} ${Math.max(...xs)},${geo.anyY}`} fill="none" strokeDasharray="4 4" {...stroke(sel)} />
            <polyline points={`${t},${geo.anyY} ${t},${geo.cardBot}`} fill="none" strokeDasharray="4 4" {...stroke(sel)} />
            {head(t, geo.cardBot, true, sel)}
          </g>
        );
      })}
      {geo.fwd.map((e) => pill((cx(e.a) + cx(e.b)) / 2, geo.cardTop - 40 - LANE * ((geo.fl.get(e.index) ?? 1) - 1), e.edge.label, selected === e.index, e.index))}
      {geo.back.map((e) => pill((cx(e.a) + cx(e.b)) / 2, geo.cardBot + 36 + LANE * ((geo.bl.get(e.index) ?? 1) - 1), e.edge.label, selected === e.index, e.index))}
      {geo.any.map((e) => pill((cx(0) + cx(n - 1)) / 2, geo.anyY, e.edge.label, selected === e.index, e.index))}
      {stages.map((s, i) => (
        <foreignObject key={s.value} x={cx(i) - 56} y={geo.cardTop} width={CARD_W} height={CARD_H}>
          <div className="flex h-full flex-col justify-center gap-1.5 rounded-[6px] bg-surface px-1.5 shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
            <StagePill stage={s} />
          </div>
        </foreignObject>
      ))}
    </svg>
  );
}
