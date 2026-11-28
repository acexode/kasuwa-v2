'use client';

import { useTranslations } from 'next-intl';

import type { JourneyStep } from '@kasuwa/shared';
import { type IconComponent, AddTaskIcon, ClockIcon, ConditionIcon, ConversationsIcon, EditIcon, EmailIcon, PlusIcon, SmsIcon, TriggerIcon } from '@kasuwa/ui';
import { layoutJourney, NODE_H, NODE_W } from './journey-layout';

const ICONS: Record<JourneyStep['type'], IconComponent> = {
  send_email: EmailIcon, send_whatsapp: ConversationsIcon, send_sms: SmsIcon, wait: ClockIcon, wait_until_event: ClockIcon, branch: ConditionIcon, update_field: EditIcon, add_to_list: PlusIcon, notify_owner: AddTaskIcon,
};

const PAD = 40;
const TRIG_H = 66;
const LEAD = 44;

/**
 * Flow diagram of a journey: one card per step with its type, name and (in the live view) a count, joined by right-angled connectors.
 * `counts` are the people waiting at each step now; the API does not yet report per-step totals.
 */
export function JourneyCanvas({ start, steps, selected, onSelect, counts }: { start: string | null; steps: JourneyStep[]; selected?: string | null; onSelect?: (id: string) => void; counts?: Record<string, number> }) {
  const t = useTranslations('marketing');
  const { nodes, edges, width, height } = layoutJourney(start, steps);
  const pos = new Map(nodes.map((n) => [n.id, n]));
  if (!steps.length) return <p className="text-sm text-slate">{t('journeys.canvasEmpty')}</p>;
  const startNode = start ? pos.get(start) : undefined;
  const oy = PAD + TRIG_H + LEAD;
  const W = width + PAD * 2;
  const H = height + oy + PAD;
  return (
    <div className="relative min-h-[360px] overflow-auto bg-surface-sunken [background-image:radial-gradient(var(--k-ring)_1px,transparent_1px)] [background-size:16px_16px]">
      <div className="relative mx-auto" style={{ width: W, height: H }}>
        <svg role="img" aria-label={t('journeys.canvas')} className="absolute inset-0" width={W} height={H}>
          {startNode && <path d={`M${PAD + startNode.x + NODE_W / 2} ${PAD + TRIG_H} V${oy}`} fill="none" className="stroke-slate" strokeWidth={1.5} />}
          {edges.map((e, i) => {
            const a = pos.get(e.from)!;
            const b = pos.get(e.to)!;
            const x1 = PAD + a.x + NODE_W / 2;
            const y1 = oy + a.y + NODE_H;
            const x2 = PAD + b.x + NODE_W / 2;
            const y2 = oy + b.y;
            const back = y2 <= y1;
            const mid = back ? y1 + 22 : y1 + (y2 - y1) / 2;
            const d = back ? `M${x1} ${y1} V${mid} H${x1 + NODE_W / 2 + 40} V${y2 - 22} H${x2} V${y2}` : `M${x1} ${y1} V${mid} H${x2} V${y2}`;
            return (
              <g key={i}>
                <path d={d} fill="none" className="stroke-slate" strokeWidth={1.5} />
                {e.label && <text x={Math.min(x1, x2)} y={mid - 6} className="fill-slate text-[11px]">{t(`journeys.edge.${e.label}`)}</text>}
              </g>
            );
          })}
        </svg>
        {startNode && (
          <div className="absolute flex items-center gap-2.5 rounded-[10px] bg-surface px-3 shadow-[0_0_0_1px_var(--k-ring-control)]" style={{ left: PAD + startNode.x, top: PAD, width: NODE_W, height: TRIG_H }}>
            <span aria-hidden className="flex size-7 flex-none items-center justify-center rounded-[7px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><TriggerIcon size={15} /></span>
            <span className="flex flex-col"><span className="text-[11px] font-medium tracking-[0.06em] text-slate">{t('journeys.trigger').toUpperCase()}</span><span className="text-[13.5px] font-semibold">{t('journeys.enters')}</span></span>
          </div>
        )}
        {nodes.map((n) => {
          const Icon = ICONS[n.step.type];
          const on = selected === n.id;
          const count = counts?.[n.id];
          return (
            <button
              key={n.id}
              type="button"
              onClick={() => onSelect?.(n.id)}
              aria-label={`${n.id} ${t(`journeys.type.${n.step.type}`)}`}
              aria-pressed={on}
              className={`absolute flex items-center gap-2.5 rounded-[10px] px-3 text-left ${on ? 'bg-jade-tint shadow-[0_0_0_1.5px_var(--k-jade)]' : 'bg-surface shadow-[0_0_0_1px_var(--k-ring-control)]'}`}
              style={{ left: PAD + n.x, top: oy + n.y, width: NODE_W, height: NODE_H }}
            >
              <span aria-hidden className="flex size-7 flex-none items-center justify-center rounded-[7px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><Icon size={15} /></span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[11px] font-medium tracking-[0.06em] text-slate">{t(`journeys.type.${n.step.type}`).toUpperCase()}</span>
                <span className="truncate text-[13.5px] font-semibold">{n.id}</span>
              </span>
              {count !== undefined && <span className="flex flex-col items-end"><span className="text-[15px] font-semibold tabular-nums">{count.toLocaleString()}</span><span className="text-[11px] text-slate">{t('journeys.waitingNow')}</span></span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
