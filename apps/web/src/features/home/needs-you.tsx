'use client';

import { BellOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Avatar, Button, cn, IconButton, Popover, toast, CheckIcon, ChevronRightIcon } from '@kasuwa/ui';
import { snoozeChoices, type NeedItem, type SnoozeChoice, type Tone } from './today-model';

export type NeedsActions = {
  /** Called after the strike and collapse finish. */
  done: (item: NeedItem) => void;
  undo: (item: NeedItem) => void;
  snooze: (item: NeedItem, choice: SnoozeChoice) => void;
};

const STRIKE_MS = 600;
const COLLAPSE_MS = 180;

const toneBar: Record<Tone, string> = { breach: 'shadow-[inset_2px_0_0_var(--color-status-critical)]', risk: 'shadow-[inset_2px_0_0_var(--color-status-wrap)]', info: '' };
const toneText: Record<Tone, string> = { breach: 'text-status-critical-text', risk: 'text-status-wrap-text', info: 'text-fg-muted' };

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const m = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    if (!m) return;
    setReduced(m.matches);
    const on = () => setReduced(m.matches);
    m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return reduced;
}

/**
 * Items keep their place while the pointer is over the list: anything new waits behind "N new · show", so
 * nothing re-ranks under the cursor.
 */
export function useStableItems(items: NeedItem[], hovering: boolean) {
  const [held, setHeld] = useState<NeedItem[] | null>(null);
  useEffect(() => {
    if (!hovering) setHeld(null);
    else setHeld((h) => h ?? items);
  }, [hovering]); // `items` is read once, when the pointer enters
  if (!held) return { shown: items, pending: 0, release: () => setHeld(null) };
  const live = new Map(items.map((i) => [i.id, i]));
  const shown = held.filter((i) => live.has(i.id)).map((i) => live.get(i.id)!);
  const pending = items.filter((i) => !held.some((h) => h.id === i.id)).length;
  return { shown, pending, release: () => setHeld(null) };
}

/** Touch swipe on a row: right completes, left snoozes. The row follows the finger; short of the threshold it springs back. */
const SWIPE_AT = 80;
function useSwipe(onRight: () => void, onLeft: () => void) {
  const start = useRef<{ x: number; y: number; locked: 'x' | 'y' | null } | null>(null);
  const [dx, setDx] = useState(0);
  return {
    dx,
    handlers: {
      onTouchStart: (e: React.TouchEvent) => { const p = e.touches[0]!; start.current = { x: p.clientX, y: p.clientY, locked: null }; },
      onTouchMove: (e: React.TouchEvent) => {
        const s = start.current;
        if (!s) return;
        const p = e.touches[0]!;
        const mx = p.clientX - s.x;
        const my = p.clientY - s.y;
        if (!s.locked && (Math.abs(mx) > 8 || Math.abs(my) > 8)) s.locked = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
        if (s.locked === 'x') setDx(Math.max(-140, Math.min(140, mx)));
      },
      onTouchEnd: () => {
        const moved = dx;
        start.current = null;
        setDx(0);
        if (moved >= SWIPE_AT) onRight();
        else if (moved <= -SWIPE_AT) onLeft();
      },
    },
  };
}

function Row({ item, phase, focused, now, onFocus, onRun, onDone, onUndoInline, onSnooze, snoozeOpen, setSnoozeOpen, reduced, card }: {
  card?: boolean;
  item: NeedItem; phase: 'idle' | 'struck' | 'collapsing'; focused: boolean; now: Date; reduced: boolean;
  onFocus: () => void; onRun: () => void; onDone: () => void; onUndoInline: () => void; onSnooze: (c: SnoozeChoice) => void; snoozeOpen: boolean; setSnoozeOpen: (o: boolean) => void;
}) {
  const t = useTranslations('home');
  const choices = snoozeChoices(now, !!item.waiting);
  const swipe = useSwipe(onDone, () => setSnoozeOpen(true));
  const struck = phase !== 'idle';
  if (struck && reduced) {
    return (
      <li className="flex h-10 items-center gap-2 border-b border-divider px-4 text-sm text-fg-muted" data-testid="need-done">
        {t('needs.doneInline')}
        <button type="button" className="font-medium text-primary underline" onClick={onUndoInline}>{t('needs.undo')}</button>
      </li>
    );
  }
  return (
    <li
      data-testid="need-row" data-need-id={item.id}
      className={cn('grid transition-[grid-template-rows,opacity] ease-out', phase === 'collapsing' ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr]')}
      style={{ transitionDuration: `${COLLAPSE_MS}ms` }}
    >
      <div className="relative min-h-0 overflow-hidden">
        {swipe.dx !== 0 && (
          <div aria-hidden className={cn('absolute inset-0 flex items-center px-5 text-md font-semibold md:hidden', swipe.dx > 0 ? 'justify-start bg-jade text-white' : 'justify-end bg-seg-track text-slate-strong')}>
            {swipe.dx > 0 ? <><CheckIcon size={18} className="mr-2" />{t('needs.done')}</> : <><BellOff size={18} className="mr-2" />{t('needs.snooze')}</>}
          </div>
        )}
        <div
          tabIndex={focused ? 0 : -1} data-need-row onFocus={onFocus}
          style={swipe.dx ? { transform: `translateX(${swipe.dx}px)` } : undefined}
          {...swipe.handlers}
          className={cn('group relative flex items-center gap-4 border-b border-divider py-3 pr-3 outline-none focus-visible:bg-surface-hover max-md:min-h-[72px] max-md:gap-3 max-md:bg-surface max-md:px-4 max-md:py-2.5', card ? 'pl-3 last:border-b-0' : 'pl-4', toneBar[item.tone], struck && 'opacity-55')}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1 max-md:gap-[3px]" onClick={() => { if (window.matchMedia?.('(max-width: 767.98px)').matches) onRun(); }}>
            <span className="text-xs text-fg-muted max-md:text-[12px]">
              {item.tone !== 'info' && <span className={cn('font-semibold', toneText[item.tone])}>{t(`needs.tone.${item.tone}`)} · </span>}
              {t(`needs.kind.${item.kind}`)}
            </span>
            <span className="relative flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="relative text-md font-semibold max-md:text-[15.5px] max-md:leading-[1.3]">
                {item.title}
                {struck && !reduced && <span aria-hidden className="absolute top-1/2 left-0 h-px w-full origin-left bg-fg animate-[today-strike_120ms_linear_forwards]" />}
              </span>
              {item.subject && item.subject !== item.title && (
                <span className="inline-flex h-6 items-center gap-1.5 rounded-sm pr-2 text-sm font-medium max-md:hidden">
                  <Avatar name={item.subject} size="xs" />
                  <span className="truncate">{item.subject}</span>
                </span>
              )}
            </span>
            <span className="truncate text-base text-fg-muted max-md:text-[13px] max-md:text-slate-strong">{item.subject && item.subject !== item.title && <span className="md:hidden">{item.subject} · </span>}{item.reason}</span>
          </div>
          {item.action && (
            <Button size="sm" variant={item.tone === 'breach' ? 'primary' : 'secondary'} onClick={onRun} className="shrink-0 max-md:sr-only">{t(item.action.labelKey)}</Button>
          )}
          <span className="ml-1 flex gap-0.5 max-md:sr-only">
            <Popover
              open={snoozeOpen} onOpenChange={setSnoozeOpen} align="end" className="w-60"
              trigger={<IconButton label={t('needs.snooze')} title={t('needs.snoozeHint')} variant="ghost" size="sm" icon={<BellOff size={15} />} />}
            >
              <ul role="menu" aria-label={t('needs.snooze')} className="flex flex-col">
                {choices.map((c) => (
                  <li key={c.id}>
                    <button type="button" role="menuitem" className="flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-base hover:bg-surface-hover" onClick={() => { setSnoozeOpen(false); onSnooze(c); }}>
                      <span>{t(`needs.snoozeOption.${c.id}`)}</span>
                      {c.id !== 'reply' && <span className="text-sm text-fg-muted tabular-nums">{c.id === 'later' ? c.until.toTimeString().slice(0, 5) : c.until.toLocaleDateString(undefined, { weekday: 'short' })}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </Popover>
            <IconButton label={t('needs.done')} title={t('needs.doneHint')} variant="ghost" size="sm" icon={<CheckIcon size={15} />} onClick={onDone} />
          </span>
          {item.action && <ChevronRightIcon size={16} className="shrink-0 text-slate md:hidden" aria-hidden />}
        </div>
      </div>
    </li>
  );
}

/** "Needs you": ranked rows you finish in place. Keys: J/K move, Enter runs the action, Y done, H snooze, Z undo. */
/** `card` drops the section header (the dashboard widget carries the title and count) and tightens the rows. */
export function NeedsYou({ items, actions, empty, headerHint, card }: { items: NeedItem[]; actions: NeedsActions; empty: React.ReactNode; headerHint?: React.ReactNode; card?: boolean }) {
  const t = useTranslations('home');
  const router = useRouter();
  const reduced = useReducedMotion();
  const [hovering, setHovering] = useState(false);
  const { shown, pending, release } = useStableItems(items, hovering);
  const [phase, setPhase] = useState<Record<string, 'struck' | 'collapsing'>>({});
  const [focusId, setFocusId] = useState<string | null>(null);
  const [snoozeId, setSnoozeId] = useState<string | null>(null);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>[]>>({});
  const last = useRef<NeedItem | null>(null);
  const [now] = useState(() => new Date());
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => () => Object.values(timers.current).flat().forEach(clearTimeout), []);

  const clear = (id: string) => { (timers.current[id] ?? []).forEach(clearTimeout); delete timers.current[id]; };
  const dropPhase = (id: string) => setPhase((p) => { const n = { ...p }; delete n[id]; return n; });

  const finish = useCallback((item: NeedItem) => {
    actions.done(item);
    last.current = item;
    dropPhase(item.id);
    toast({ title: t('needs.doneToast', { title: item.title }), action: { label: t('needs.undo'), onClick: () => { actions.undo(item); last.current = null; } }, duration: 5000 });
  }, [actions, t]);

  const markDone = useCallback((item: NeedItem) => {
    if (phase[item.id]) return;
    setPhase((p) => ({ ...p, [item.id]: 'struck' }));
    if (reduced) {
      timers.current[item.id] = [setTimeout(() => finish(item), STRIKE_MS)];
      return;
    }
    timers.current[item.id] = [
      setTimeout(() => setPhase((p) => ({ ...p, [item.id]: 'collapsing' })), STRIKE_MS),
      setTimeout(() => finish(item), STRIKE_MS + COLLAPSE_MS),
    ];
  }, [phase, reduced, finish]);

  const undoInline = (item: NeedItem) => { clear(item.id); dropPhase(item.id); };
  const run = (item: NeedItem) => { if (item.action) router.push(item.action.href); };

  const move = (dir: 1 | -1) => {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-need-row]') ?? []);
    if (!rows.length) return;
    const i = rows.findIndex((r) => r === document.activeElement);
    const next = rows[Math.min(rows.length - 1, Math.max(0, i + dir))]!;
    next.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const cur = shown.find((i) => i.id === focusId);
    const k = e.key.toLowerCase();
    if (k === 'j') { e.preventDefault(); move(1); }
    else if (k === 'k') { e.preventDefault(); move(-1); }
    else if (k === 'enter' && cur && (e.target as HTMLElement).hasAttribute('data-need-row')) { e.preventDefault(); run(cur); }
    else if (k === 'y' && cur) { e.preventDefault(); markDone(cur); }
    else if (k === 'h' && cur) { e.preventDefault(); setSnoozeId(cur.id); }
    else if (k === 'z' && last.current) { e.preventDefault(); actions.undo(last.current); last.current = null; }
  };

  const firstId = focusId ?? shown[0]?.id ?? null;

  return (
    <section aria-label={t('needs.title')} className="flex min-w-0 flex-col" onKeyDown={onKeyDown}>
      {!card && <div className="flex items-baseline justify-between border-b border-fg pb-2.5 max-md:border-b-0 max-md:px-4 max-md:pt-[18px] max-md:pb-2">
        <h2 className="m-0 text-xs font-semibold tracking-[0.08em] uppercase max-md:text-slate-strong">{t('needs.title')}</h2>
        <span className="text-sm text-fg-muted max-md:text-[13px] max-md:text-slate">{headerHint ?? t('needs.count', { count: shown.length })}</span>
      </div>}
      {pending > 0 && (
        <button type="button" className="border-b border-divider py-2 pl-4 text-left text-sm text-fg-muted hover:text-fg" onClick={release}>
          {t('needs.newItems', { count: pending })} <span className="font-medium text-primary underline">{t('needs.show')}</span>
        </button>
      )}
      {shown.length > 0 && <p className="m-0 px-4 pt-2 pb-0 text-[12.5px] text-slate md:hidden order-last">{t('needs.swipeHint')}</p>}
      {shown.length === 0 ? (
        <div className="py-8 text-md text-fg-muted" data-testid="needs-clear">{empty}</div>
      ) : (
        <ul ref={listRef} className="m-0 list-none border-ring p-0 max-md:border-y max-md:bg-surface" onPointerEnter={() => setHovering(true)} onPointerLeave={() => setHovering(false)}>
          {shown.map((item) => (
            <Row
              key={item.id} item={item} phase={phase[item.id] ?? 'idle'} focused={firstId === item.id} now={now} reduced={reduced} card={card}
              onFocus={() => setFocusId(item.id)} onRun={() => run(item)} onDone={() => markDone(item)} onUndoInline={() => undoInline(item)}
              onSnooze={(c) => actions.snooze(item, c)} snoozeOpen={snoozeId === item.id} setSnoozeOpen={(o) => setSnoozeId(o ? item.id : null)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
