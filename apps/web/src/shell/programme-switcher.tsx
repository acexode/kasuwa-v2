'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import { cn, Popover, Sheet, toast, CheckIcon, ChevronsUpDownIcon, SearchIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { chooseProgramme, useProgrammeChoice } from '@/navigation/shell-prefs';
import { createStore } from './registry/store';

export type Programme = { id: string; name: string; slug: string; isDefault: boolean };

const open = createStore(false);
export const openProgrammeSwitcher = () => open.set(true);
export const useProgrammeSwitcherOpen = () => open.use();

/** Phone-width layout (below md). The sheet serves it; the popover serves everything wider, so only one of them opens. */
const NARROW = '(max-width: 767px)';
const subscribeNarrow = (cb: () => void) => {
  const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(NARROW) : null;
  mq?.addEventListener('change', cb);
  return () => mq?.removeEventListener('change', cb);
};
const useNarrow = () => useSyncExternalStore(subscribeNarrow, () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(NARROW).matches : false), () => false);

export function useProgrammes(tenant: string, enabled = true) {
  return useQuery({
    queryKey: qk(tenant, 'programmes'),
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const r = await api.get<ListResponse<Programme>>('/programmes');
      return Array.isArray(r.data) ? r.data : [];
    },
  });
}

/** The programme currently shown: the person's last pick, else the tenant default, else the first. */
export function useCurrentProgramme(tenant: string, enabled = true) {
  const list = useProgrammes(tenant, enabled).data ?? [];
  const chosen = useProgrammeChoice(tenant);
  return { list, current: list.find((p) => p.id === chosen) ?? list.find((p) => p.isDefault) ?? list[0] ?? null };
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

function Tile({ name, className }: { name: string; className?: string }) {
  return (
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center rounded-menu bg-rail-active-bg text-sm font-bold text-rail-text-strong shadow-[inset_0_0_0_1px_var(--k-rail-active-ring)]', className)}>
      {initials(name)}
    </span>
  );
}

/** The panel body, shared by the rail popover and the mobile sheet. */
export function ProgrammeList({ tenant, onDone }: { tenant: string; onDone: () => void }) {
  const t = useTranslations('shell.programme');
  const router = useRouter();
  const { state } = useAuth();
  const { list, current } = useCurrentProgramme(tenant);
  const [q, setQ] = useState('');
  const match = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
  const shown = list.filter((p) => match(p.name));
  const others = (state.me?.memberships ?? []).filter((m) => m.slug !== tenant && match(m.name));

  const pick = (p: Programme) => {
    onDone();
    if (p.id === current?.id) return;
    const prev = current;
    chooseProgramme(tenant, p.id);
    toast({
      title: t('now', { name: p.name }),
      action: prev ? { label: t('goBack'), onClick: () => chooseProgramme(tenant, prev.id) } : undefined,
    });
  };

  const row = 'flex w-full items-center gap-2.5 rounded-menu px-2 py-1.5 text-left outline-none hover:bg-surface-active focus-visible:bg-surface-active';
  const heading = 'px-2 pt-2 pb-0.5 text-xs font-medium tracking-[0.12em] text-rail-label uppercase';
  return (
    <div className="k-rail-scope flex w-72 max-w-[calc(100vw-1.5rem)] flex-col gap-1 rounded-menu p-1.5 shadow-[0_0_0_1px_var(--k-rail-active-ring)]">
      <label className="flex h-8 items-center gap-2 rounded-menu bg-rail-card px-2 text-base text-rail-label shadow-[inset_0_0_0_1px_var(--k-rail-card-ring)]">
        <SearchIcon size={14} aria-hidden />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('find')}
          aria-label={t('find')}
          className="min-w-0 flex-1 bg-transparent text-fg outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-rail-label"
        />
      </label>
      <div role="menu" aria-label={t('title')} className="flex flex-col gap-0.5">
        <div className={heading}>{t('yours')}</div>
        {shown.length === 0 && <div className="px-2 py-2 text-sm text-rail-label">{t('none')}</div>}
        {shown.map((p) => (
          <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === current?.id} onClick={() => pick(p)} className={cn(row, p.id === current?.id && 'bg-surface-active')}>
            <Tile name={p.name} className="size-7" />
            <span className="min-w-0 flex-1 truncate text-base font-medium text-fg">{p.name}</span>
            {p.id === current?.id && <CheckIcon size={14} className="text-jade-glow" aria-label={t('current')} />}
          </button>
        ))}
        {others.length > 0 && <div className={heading}>{t('others')}</div>}
        {others.map((m) => (
          <button key={m.slug} type="button" role="menuitemradio" aria-checked={false} onClick={() => { onDone(); router.push(`/${m.slug}`); }} className={row}>
            <Tile name={m.name} className="size-7" />
            <span className="min-w-0 flex-1 truncate text-base font-medium text-fg">{m.name}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-1 border-t border-rail-border pt-1.5">
        <button type="button" onClick={() => { onDone(); router.push('/create-workspace'); }} className={cn(row, 'text-base font-medium text-fg')}>
          <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-menu text-lg text-jade-glow shadow-[inset_0_0_0_1px_var(--k-rail-active-ring)]">+</span>
          {t('createWorkspace')}
        </button>
        <span className="px-2 pb-0.5 text-xs text-rail-label">{t('hint')}</span>
      </div>
    </div>
  );
}

/** Workspace block at the top of the rail: workspace name, then the programme you are in (a room, not a filter). */
export function ProgrammeBlock({ tenant, collapsed = false }: { tenant: string; collapsed?: boolean }) {
  const t = useTranslations('shell.programme');
  const { state } = useAuth();
  const wanted = useProgrammeSwitcherOpen();
  const narrow = useNarrow();
  const isOpen = wanted && !narrow;
  const { list, current } = useCurrentProgramme(tenant);
  const ws = state.me?.memberships.find((m) => m.slug === tenant)?.name ?? tenant;
  // One programme: it is the workspace's subtitle. Several: the scope block names the room you are in.
  const multi = list.length > 1;
  return (
    <Popover open={isOpen} onOpenChange={open.set} className="border-0 bg-transparent p-0 shadow-none" trigger={collapsed ? (
      <button type="button" aria-haspopup="dialog" aria-expanded={isOpen} aria-label={t('switch')} className="mx-auto outline-none focus-visible:ring-2 focus-visible:ring-jade-glow">
        <Tile name={current?.name ?? ws} className="size-8 rounded-menu" />
      </button>
    ) : (
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={t('switch')}
        className="flex w-full flex-col rounded-[10px] bg-rail-card p-2 text-left leading-[normal] shadow-[inset_0_0_0_1px_var(--k-rail-card-ring)] outline-none focus-visible:ring-2 focus-visible:ring-jade-glow"
      >
        <span className="flex items-center gap-2.5">
          <Tile name={ws} className="size-7" />
          <span className="flex min-w-0 flex-1 flex-col gap-px">
            <span className="truncate text-md leading-[normal] font-semibold text-fg">{ws}</span>
            {!multi && current && <span className="truncate text-sm leading-[normal] text-rail-label">{current.name}</span>}
          </span>
          <ChevronsUpDownIcon size={14} className="shrink-0 text-rail-label" aria-hidden />
        </span>
        {multi && current && (
          <span className="mt-2 flex flex-col gap-px rounded-r-menu bg-rail-scope-bg py-1.5 pr-2 pl-2.5 shadow-[inset_2px_0_0_var(--k-jade-glow)]">
            <span className="truncate text-base leading-[normal] font-semibold text-fg">{current.name}</span>
            <span className="text-sm leading-[normal] text-rail-label">{t('count', { count: list.length })}</span>
          </span>
        )}
      </button>
    )}>
      <ProgrammeList tenant={tenant} onDone={() => open.set(false)} />
    </Popover>
  );
}

/** Mobile: the switcher as a sheet, opened from the top bar chip. */
export function ProgrammeSheet({ tenant }: { tenant: string }) {
  const t = useTranslations('shell.programme');
  const wanted = useProgrammeSwitcherOpen();
  const narrow = useNarrow();
  const isOpen = wanted && narrow;
  return (
    <Sheet open={isOpen} onOpenChange={open.set} side="left" title={t('title')} className="max-w-xs">
      <div className="flex flex-col gap-2 p-3">
        <p className="text-sm text-slate">{t('everything')}</p>
        <ProgrammeList tenant={tenant} onDone={() => open.set(false)} />
      </div>
    </Sheet>
  );
}

export function ProgrammeChip({ tenant }: { tenant: string }) {
  const t = useTranslations('shell.programme');
  const { current } = useCurrentProgramme(tenant);
  const { state } = useAuth();
  const ws = state.me?.memberships.find((m) => m.slug === tenant)?.name ?? tenant;
  return (
    <button type="button" aria-haspopup="dialog" aria-label={t('switch')} onClick={openProgrammeSwitcher} className="flex h-11 min-w-0 items-center gap-2 rounded-[10px] bg-rail-card py-0 pr-2.5 pl-1.5 text-left shadow-[inset_0_0_0_1px_var(--k-rail-active-ring)] outline-none focus-visible:ring-2 focus-visible:ring-jade-glow md:hidden">
      <span aria-hidden className="flex size-[30px] shrink-0 items-center justify-center rounded-[7px] bg-rail-active-bg text-[11px] font-bold text-rail-text-strong shadow-[inset_0_0_0_1px_var(--k-rail-active-ring)]">{ws.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-[14px] font-semibold text-rail-text-strong">{ws}</span>
        {current && <span className="truncate text-[11.5px] text-rail-label">{current.name}</span>}
      </span>
      <ChevronsUpDownIcon size={14} className="shrink-0 text-rail-label" aria-hidden />
    </button>
  );
}

/** Desktop top bar, left edge (app frame rebuild): workspace tile and name; opens the same programme switcher. */
export function WorkspaceSwitcher({ tenant }: { tenant: string }) {
  const t = useTranslations('shell.programme');
  const { state } = useAuth();
  const wanted = useProgrammeSwitcherOpen();
  const narrow = useNarrow();
  const isOpen = wanted && !narrow;
  const ws = state.me?.memberships.find((m) => m.slug === tenant)?.name ?? tenant;
  const initials = ws.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <Popover open={isOpen} onOpenChange={open.set} className="border-0 bg-transparent p-0 shadow-none" trigger={
      <button type="button" aria-haspopup="dialog" aria-expanded={isOpen} aria-label={t('switch')} className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[10px] pr-2 pl-1 text-[14px] font-semibold text-ink outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus">
        <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-[8px] bg-rail text-[12px] font-bold text-rail-text-strong">{initials}</span>
        <span className="max-w-56 truncate">{ws}</span>
        <ChevronsUpDownIcon size={14} className="shrink-0 text-slate" aria-hidden />
      </button>
    }>
      <ProgrammeList tenant={tenant} onDone={() => open.set(false)} />
    </Popover>
  );
}
