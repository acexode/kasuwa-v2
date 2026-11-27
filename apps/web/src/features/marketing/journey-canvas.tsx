'use client';

import { useTranslations } from 'next-intl';
import type { JourneyStep } from '@kasuwa/shared';
import { layoutJourney, NODE_H, NODE_W } from './journey-layout';

/** Read-only flow diagram of a journey. Colours come from design tokens via Tailwind classes on SVG parts. */
export function JourneyCanvas({ start, steps, selected, onSelect }: { start: string | null; steps: JourneyStep[]; selected?: string | null; onSelect?: (id: string) => void }) {
  const t = useTranslations('marketing');
  const { nodes, edges, width, height } = layoutJourney(start, steps);
  const pos = new Map(nodes.map((n) => [n.id, n]));
  if (!steps.length) return <p className="text-sm text-fg-muted">{t('journeys.canvasEmpty')}</p>;
  return (
    <div className="overflow-auto rounded border border-border bg-bg-subtle p-2">
      <svg role="img" aria-label={t('journeys.canvas')} width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        <defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" className="fill-fg-muted" /></marker></defs>
        {edges.map((e, i) => {
          const a = pos.get(e.from)!;
          const b = pos.get(e.to)!;
          const x1 = a.x + NODE_W / 2;
          const y1 = a.y + NODE_H;
          const x2 = b.x + NODE_W / 2;
          const y2 = b.y;
          const back = y2 <= y1; // loops through a wait step go round the side
          const d = back ? `M${x1} ${y1} C${x1 + NODE_W} ${y1 + 20}, ${x2 + NODE_W} ${y2 - 20}, ${x2} ${y2}` : `M${x1} ${y1} C${x1} ${y1 + 18}, ${x2} ${y2 - 18}, ${x2} ${y2}`;
          return (
            <g key={i}>
              <path d={d} fill="none" className="stroke-fg-muted" strokeWidth={1.5} markerEnd="url(#arrow)" />
              {e.label && <text x={(x1 + x2) / 2 + 4} y={(y1 + y2) / 2} className="fill-fg-muted text-[10px]">{t(`journeys.edge.${e.label}`)}</text>}
            </g>
          );
        })}
        {nodes.map((n) => (
          <g key={n.id} transform={`translate(${n.x} ${n.y})`} onClick={() => onSelect?.(n.id)} className={onSelect ? 'cursor-pointer' : undefined} role={onSelect ? 'button' : undefined} aria-label={`${n.id} ${t(`journeys.type.${n.step.type}`)}`}>
            <rect width={NODE_W} height={NODE_H} rx={8} className={`${selected === n.id ? 'stroke-primary' : 'stroke-border'} fill-surface`} strokeWidth={selected === n.id ? 2 : 1} />
            <text x={10} y={18} className="fill-fg text-[12px] font-medium">{n.id === start ? '▶ ' : ''}{t(`journeys.type.${n.step.type}`)}</text>
            <text x={10} y={34} className="fill-fg-muted text-[10px]">{n.id}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}
