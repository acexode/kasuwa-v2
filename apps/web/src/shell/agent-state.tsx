'use client';

import { Coffee, Timer, UserCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { cn, Popover, ChevronDownIcon, EndCallIcon, ExitIcon } from '@kasuwa/ui';
import { setAgentState, useAgentState, type AgentState } from '@/navigation/shell-prefs';
import { useCurrentProgramme } from './programme-switcher';

export const BREAK_REASONS = ['lunch', 'prayer', 'training', 'comfort'] as const;

const tone: Record<AgentState, { box: string; dot: string }> = {
  available: { box: 'bg-status-available-tint text-status-available-text', dot: 'bg-status-available' },
  wrap: { box: 'bg-status-wrap-tint text-status-wrap-text', dot: 'bg-status-wrap' },
  break: { box: 'bg-status-wrap-tint text-status-wrap-text', dot: 'bg-status-wrap' },
  offline: { box: 'bg-status-offline-tint text-status-offline-text', dot: 'bg-status-offline-dot' },
};

export function formatElapsed(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function useElapsed(since: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return formatElapsed(now - since);
}

export function useAgentLabel(state: AgentState) {
  const t = useTranslations('shell.agent');
  return t(`state.${state}`);
}

/**
 * Agent-state chip for the top bar. The state is kept on this device; pushing it to the dialler needs an API that
 * does not exist yet (the telephony module only receives agent.state events), so the menu is honest about being local.
 */
export function AgentStateMenu({ tenant, compact = false, pill = false }: { tenant: string; compact?: boolean; pill?: boolean }) {
  const t = useTranslations('shell.agent');
  const rec = useAgentState(tenant);
  const { current } = useCurrentProgramme(tenant);
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const elapsed = useElapsed(rec.since);
  const label = useAgentLabel(rec.state);
  const c = tone[rec.state];

  const set = (s: AgentState, reason?: string) => {
    setAgentState(tenant, s, reason);
    setOpen(false);
    setPicking(false);
  };
  const row = 'flex w-full items-center gap-2.5 rounded-menu px-2.5 py-1.5 text-left text-base outline-none hover:bg-seg-track focus-visible:bg-seg-track';
  const option = (s: AgentState, icon: ReactNode, name: string, hint: string, onClick: () => void) => (
    <button key={s} type="button" role="menuitemradio" aria-checked={rec.state === s} onClick={onClick} className={cn(row, rec.state === s && 'bg-seg-track')}>
      <span className="text-slate" aria-hidden>{icon}</span>
      <span className="flex min-w-0 flex-col"><span className="font-medium text-ink">{name}</span><span className="truncate text-sm text-slate">{hint}</span></span>
    </button>
  );

  return (
    <Popover
      open={open}
      onOpenChange={(o) => { setOpen(o); if (!o) setPicking(false); }}
      align="end"
      className="w-72 p-1.5"
      trigger={
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={t('aria', { state: label, time: elapsed })}
          className={cn(
            pill
              // App-frame rebuild: a quiet 32px presence pill, state name only; the time in state is in the label and the menu.
              ? 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-focus'
              : 'inline-flex h-[30px] items-center gap-2 rounded-full pr-2 pl-2.5 text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-jade-glow',
            c.box,
            !pill && 'max-md:!bg-rail-card max-md:!text-rail-text max-md:shadow-[inset_0_0_0_1px_var(--k-rail-active-ring)]',
          )}
        >
          <span aria-hidden className={cn(pill ? 'size-2 rounded-full' : 'size-[7px] rounded-full', c.dot, !pill && rec.state === 'available' && 'shadow-[0_0_0_3px_color-mix(in_oklab,var(--k-status-available)_20%,transparent)]')} />
          {!compact && <span>{label}</span>}
          {!compact && !pill && <span className="font-mono text-sm font-medium tabular-nums">{elapsed}</span>}
          {!pill && <ChevronDownIcon size={14} aria-hidden />}
        </button>
      }
    >
      <div role="menu" aria-label={t('menu')} className="flex flex-col gap-0.5">
        <div className="px-2.5 pt-1 pb-1 text-xs font-medium tracking-[0.06em] text-slate uppercase">{t('yourState', { programme: current?.name ?? '' })}</div>
        {picking ? (
          <>
            <div className="px-2.5 pb-1 text-sm text-slate">{t('breakReason')}</div>
            {BREAK_REASONS.map((r) => (
              <button key={r} type="button" role="menuitem" onClick={() => set('break', r)} className={row}>
                <Coffee size={14} className="text-slate" aria-hidden />
                <span className="font-medium text-ink">{t(`reason.${r}`)}</span>
              </button>
            ))}
            <button type="button" role="menuitem" onClick={() => setPicking(false)} className={cn(row, 'text-slate')}>{t('back')}</button>
          </>
        ) : (
          <>
            {option('available', <UserCheck size={14} />, t('state.available'), t('hint.available'), () => set('available'))}
            {option('wrap', <Timer size={14} />, t('state.wrap'), t('hint.wrap'), () => set('wrap'))}
            {option('break', <Coffee size={14} />, `${t('state.break')}…`, t('hint.break'), () => setPicking(true))}
            <div className="my-1 border-t border-divider" />
            {option('offline', <ExitIcon size={14} />, t('signOutQueues'), t('hint.offline'), () => set('offline'))}
            <p className="flex items-start gap-1.5 px-2.5 pt-1.5 pb-1 text-xs text-slate"><EndCallIcon size={12} className="mt-px shrink-0" aria-hidden />{t('localNote')}</p>
          </>
        )}
      </div>
    </Popover>
  );
}
