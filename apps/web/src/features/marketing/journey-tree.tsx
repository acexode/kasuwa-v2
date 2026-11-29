'use client';

import { useTranslations } from 'next-intl';
import { Fragment, type ReactNode } from 'react';
import type { JourneyStep } from '@kasuwa/shared';
import { AddTaskIcon, ClockIcon, ConditionIcon, ConversationsIcon, DropdownMenu, EditIcon, EmailIcon, PlusIcon, SmsIcon, TriggerIcon, CheckIcon, cn, type IconComponent } from '@kasuwa/ui';

export type Slot = 'next' | 'yes' | 'no' | 'timeoutNext';
export type StepLive = { reached: number; waiting: number; yes: number; no: number; sent: number; failed: number; delivered?: number; read?: number; opened?: number; clicked?: number };

export const STEP_ICON: Record<JourneyStep['type'], IconComponent> = {
  send_email: EmailIcon, send_whatsapp: ConversationsIcon, send_sms: SmsIcon, wait: ClockIcon, wait_until_event: ClockIcon, branch: ConditionIcon, update_field: EditIcon, add_to_list: PlusIcon, notify_owner: AddTaskIcon,
};
/** The design's chip label for each kind of step ("Task" is the notify-owner step). */
export const STEP_CHIP: Record<JourneyStep['type'], string> = {
  send_email: 'email', send_whatsapp: 'whatsapp', send_sms: 'sms', wait: 'wait', wait_until_event: 'wait', branch: 'branch', update_field: 'update', add_to_list: 'list', notify_owner: 'task',
};
export const STEP_TYPES_ADDABLE: JourneyStep['type'][] = ['send_whatsapp', 'send_sms', 'send_email', 'wait', 'wait_until_event', 'branch', 'notify_owner', 'update_field', 'add_to_list'];

const line = <span aria-hidden className="h-5 w-px bg-ring-control" />;

function Plus({ onPick, label, types }: { onPick: (type: JourneyStep['type']) => void; label: string; types: { type: JourneyStep['type']; label: string }[] }) {
  return (
    <DropdownMenu
      trigger={<button type="button" aria-label={label} title={label} className="flex size-6 items-center justify-center rounded-full border-0 bg-surface text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-focus"><PlusIcon size={12} aria-hidden /></button>}
      items={types.map((x) => ({ label: x.label, onSelect: () => onPick(x.type) }))}
    />
  );
}

export function Chip({ icon, children, tone = 'neutral' }: { icon?: ReactNode; children: ReactNode; tone?: 'neutral' | 'jade' }) {
  return <span className={cn('inline-flex h-6 flex-none items-center gap-1 rounded-[3px] px-2 text-[12px] font-medium whitespace-nowrap', tone === 'jade' ? 'bg-jade-tint text-jade-text' : 'bg-divider text-slate-strong')}>{icon}{children}</span>;
}

export function Card({ width, selected, tint, onClick, label, children }: { width: number; selected?: boolean; tint?: boolean; onClick?: () => void; label: string; children: ReactNode }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      {...(onClick ? { type: 'button' as const, onClick, 'aria-pressed': !!selected } : {})}
      aria-label={label}
      style={{ width }}
      className={cn('box-border flex max-w-full flex-col gap-1.5 rounded-[12px] border-0 px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', tint ? 'bg-jade-tint' : 'bg-surface', selected ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[0_0_0_1px_var(--k-ring)]')}
    >
      {children}
    </Tag>
  );
}

export type TreeProps = {
  start: string | null;
  steps: JourneyStep[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Title and sub line of a step; the page knows the templates and conditions. */
  describe: (s: JourneyStep) => { title: string; sub: ReactNode };
  live?: Record<string, StepLive>;
  /** Extra line under a step in the results view. */
  stats?: (s: JourneyStep, l: StepLive | undefined) => ReactNode;
  onInsert?: (after: { id: string; slot: Slot } | 'start', type: JourneyStep['type']) => void;
  trigger: { title: string; sub: ReactNode; stats?: ReactNode };
  triggerSelected: boolean;
  onSelectTrigger: () => void;
  goal: { title: string; sub: ReactNode; stats?: ReactNode } | null;
  goalSelected: boolean;
  onSelectGoal: () => void;
  edgeLabel?: (s: JourneyStep, slot: 'yes' | 'no', l: StepLive | undefined) => string;
};

/**
 * A journey as stacked cards: the trigger, each step below the one before it, branches as two columns, and the goal at the foot.
 * A step that two paths lead to is drawn once; the second path shows where it continues.
 */
export function JourneyTree(p: TreeProps) {
  const t = useTranslations('mktA.journey');
  const byId = new Map(p.steps.map((s) => [s.id, s]));
  const drawn = new Set<string>();
  const types = STEP_TYPES_ADDABLE.map((x) => ({ type: x, label: t(`chip.${STEP_CHIP[x]}`) + (x === 'wait_until_event' ? ` · ${t('untilEvent')}` : '') }));
  const addable = p.onInsert;

  const slotPlus = (after: { id: string; slot: Slot } | 'start') => (addable ? <><Plus label={t('addStep')} types={types} onPick={(ty) => addable(after, ty)} />{line}</> : null);

  const node = (id: string | null | undefined, from: { id: string; slot: Slot } | null, width: number): ReactNode => {
    if (!id || !byId.has(id)) return null;
    const s = byId.get(id)!;
    if (drawn.has(id)) return <Chip>{t('continuesAt', { name: p.describe(s).title })}</Chip>;
    drawn.add(id);
    const d = p.describe(s);
    const Icon = STEP_ICON[s.type];
    const l = p.live?.[id];
    const extra = p.stats?.(s, l);
    const card = (
      <Card width={width} label={`${t(`chip.${STEP_CHIP[s.type]}`)}: ${d.title}`} selected={p.selected === id} onClick={() => p.onSelect(id)}>
        <div className="flex items-center gap-2"><Chip icon={<Icon size={12} aria-hidden />}>{t(`chip.${STEP_CHIP[s.type]}`)}</Chip><span className="flex-1 text-[14px] leading-[1.25] font-semibold">{d.title}</span></div>
        {d.sub && <span className="text-[13px] text-slate-strong">{d.sub}</span>}
        {extra && <span className="text-[12px] text-slate tabular-nums">{extra}</span>}
      </Card>
    );
    if (s.type === 'branch') {
      const cols: { slot: 'yes' | 'no'; target: string | null | undefined }[] = [{ slot: 'yes', target: s.yes }, { slot: 'no', target: s.no }];
      return (
        <>
          {card}
          {line}
          <div className="flex items-start gap-6 max-sm:flex-col max-sm:items-center">
            {cols.map((c) => (
              <div key={c.slot} className="flex flex-col items-center">
                <Chip>{p.edgeLabel?.(s, c.slot, l) ?? t(`edge.${c.slot}`)}</Chip>
                {line}
                {byId.has(c.target ?? '') ? node(c.target, { id, slot: c.slot }, 280) : slotPlus({ id, slot: c.slot }) ?? <span className="text-[12px] text-slate">{t('endsHere')}</span>}
              </div>
            ))}
          </div>
        </>
      );
    }
    const next = s.next && byId.has(s.next) ? s.next : null;
    return (
      <>
        {card}
        {line}
        {next ? <>{addable && <><Plus label={t('addStep')} types={types} onPick={(ty) => addable({ id, slot: 'next' }, ty)} />{line}</>}{node(next, { id, slot: 'next' }, width)}</> : (
          <>
            {s.type === 'wait_until_event' && s.timeoutNext && byId.has(s.timeoutNext) && <><Chip>{t('edge.timeout')}</Chip>{line}{node(s.timeoutNext, { id, slot: 'timeoutNext' }, width)}{line}</>}
            {slotPlus({ id, slot: 'next' })}
          </>
        )}
      </>
    );
  };

  return (
    <div className="flex min-w-0 flex-col items-center rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)] [background-image:radial-gradient(var(--k-ring-control)_1px,transparent_1px)] [background-size:16px_16px] max-sm:p-4">
      <Card width={360} selected={p.triggerSelected} onClick={p.onSelectTrigger} label={t('chip.trigger')}>
        <div className="flex items-center gap-2"><Chip icon={<TriggerIcon size={12} aria-hidden />}>{t('chip.trigger')}</Chip><span className="flex-1 text-[14px] leading-[1.25] font-semibold">{p.trigger.title}</span></div>
        {p.trigger.sub && <span className="text-[13px] text-slate-strong">{p.trigger.sub}</span>}
        {p.trigger.stats && <span className="text-[12px] text-slate tabular-nums">{p.trigger.stats}</span>}
      </Card>
      {line}
      {p.start && byId.has(p.start) && addable && <><Plus label={t('addStep')} types={types} onPick={(ty) => addable('start', ty)} />{line}</>}
      {p.start && byId.has(p.start) ? node(p.start, null, 360) : (addable ? <><Plus label={t('addStep')} types={types} onPick={(ty) => addable('start', ty)} />{line}</> : null)}
      {p.goal && (
        <Fragment>
          {p.steps.length > 0 && drawn.size > 0 && line}
          <Card width={360} tint selected={p.goalSelected} onClick={p.onSelectGoal} label={t('chip.goal')}>
            <div className="flex items-center gap-2"><Chip tone="jade" icon={<CheckIcon size={12} aria-hidden />}>{t('chip.goal')}</Chip><span className="flex-1 text-[14px] leading-[1.25] font-semibold">{p.goal.title}</span></div>
            {p.goal.sub && <span className="text-[13px] text-slate-strong">{p.goal.sub}</span>}
            {p.goal.stats && <span className="text-[12px] text-slate tabular-nums">{p.goal.stats}</span>}
          </Card>
        </Fragment>
      )}
    </div>
  );
}
