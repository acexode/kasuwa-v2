'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, cn, SearchIcon, Select } from '@kasuwa/ui';
import { useAuth } from '@/lib/auth';
import { isActive } from '@/shell/sidebar';
import { YouAttention } from './attention';
import { groupSettingsPages, useSettingsAttention, useSettingsPages, type SettingsGroupView, type SettingsPage } from './registry';
import { SettingsSearchDialog } from './settings-search';
import { useSettingsFlags } from './use-flags';

function usePageLabel() {
  const t = useTranslations();
  return (p: Pick<SettingsPage, 'label' | 'labelKey' | 'id'>) => (p.labelKey ? t(p.labelKey) : (p.label ?? p.id));
}

type Ctx = { groups: SettingsGroupView[]; current: SettingsPage | undefined; openSearch: () => void };
const SettingsCtx = createContext<Ctx | null>(null);
export const useSettingsNav = () => useContext(SettingsCtx);

const kbd = 'flex h-5 items-center rounded-[6px] px-1.5 font-mono text-[12px] leading-5 text-rail-kbd-fg shadow-[inset_0_0_0_1px_var(--k-rail-kbd-ring)]';
const dot = <span aria-hidden className="size-1.5 flex-none rounded-full bg-rail-attention-fg" />;

/** The settings sidebar replaces the app rail inside Settings: back link, search, collapsible groups with counts, workspace line. */
function SettingsAside({ tenant, groups, current, openSearch }: { tenant: string; groups: SettingsGroupView[]; current: SettingsPage | undefined; openSearch: () => void }) {
  const t = useTranslations('settingsNav');
  const tr = useTranslations();
  const label = usePageLabel();
  const { state } = useAuth();
  const attention = useSettingsAttention();
  const membership = state.me?.memberships.find((m) => m.slug === tenant);
  const workspace = membership?.name ?? tenant;
  const who = [state.me?.user.name, membership?.role].filter(Boolean).join(' · ');
  const currentGroup = groups.find((g) => g.pages.some((p) => p.id === current?.id))?.group;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const isOpen = (g: string) => open[g] ?? g === currentGroup;
  const initials = workspace.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return (
    <aside aria-label={t('title')} className="hidden w-[280px] shrink-0 flex-col gap-3 overflow-y-auto border-r border-rail-border bg-rail px-3 py-4 text-rail-text md:flex">
      <Link href={`/${tenant}`} className="flex h-8 items-center gap-2 rounded-menu px-2 text-[14px] font-semibold text-rail-text-strong no-underline hover:bg-rail-active-bg">
        <ChevronLeftIcon size={16} />
        {t('back')}
        <span className={cn('ml-auto', kbd)}>esc</span>
      </Link>
      <div className="px-2 text-[16px] font-semibold text-fg-on-primary">{t('title')}</div>
      <button type="button" onClick={openSearch} className="flex h-9 items-center gap-2 rounded-nav bg-rail-card pl-2.5 pr-2 text-left text-[14px] text-rail-label shadow-[inset_0_0_0_1px_var(--k-rail-card-ring)]">
        <SearchIcon size={16} />
        <span className="flex-1">{t('search')}</span>
        <span className={kbd}>/</span>
      </button>
      <nav aria-label={t('title')} className="flex flex-1 flex-col gap-0.5">
        {groups.map((g) => {
          const expanded = isOpen(g.group);
          const needs = g.pages.some((p) => attention.has(p.id));
          return (
            <div key={g.group} data-group={g.group} className="flex flex-col gap-0.5">
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setOpen((o) => ({ ...o, [g.group]: !expanded }))}
                className={cn('flex h-9 w-full items-center gap-2.5 rounded-menu pl-2.5 pr-2 text-left text-[14px] font-medium hover:bg-rail-active-bg hover:text-rail-text-strong', expanded ? 'text-rail-text-strong' : 'text-rail-text')}
              >
                <span className="flex-1 truncate">{tr(g.labelKey)}</span>
                {!expanded && needs && dot}
                {!expanded && <span className="text-rail-label tabular-nums">{g.pages.length}</span>}
                {expanded ? <ChevronDownIcon size={12} className="flex-none text-rail-label" /> : <ChevronRightIcon size={12} className="flex-none text-rail-label" />}
              </button>
              <div hidden={!expanded} className="flex flex-col gap-0.5">
                {g.pages.map((p) => {
                  const active = current?.id === p.id;
                  return (
                    <Link
                      key={p.id}
                      href={p.href(tenant)}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        // Same type as the main navigation rail: 12px medium, the current page semibold white on the active tile.
                        'ml-[18px] flex h-8 items-center gap-2 rounded-menu pl-4 pr-2.5 text-[13px] no-underline hover:bg-rail-active-bg hover:text-rail-text-strong',
                        active ? 'bg-rail-active-bg font-semibold text-white shadow-[inset_0_0_0_1px_var(--k-rail-active-ring)]' : 'font-medium text-rail-text',
                      )}
                    >
                      <span className="flex-1 truncate">{label(p)}</span>
                      {attention.has(p.id) && dot}
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
      <div className="flex items-center gap-2.5 border-t border-rail-border px-2 pb-1 pt-3">
        <span className="flex size-8 flex-none items-center justify-center rounded-menu bg-rail-card text-[11px] font-bold text-rail-text-strong">{initials}</span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-[12px] font-semibold text-rail-text-strong">{workspace}</span>
          {who ? <span className="truncate text-[12px] text-rail-label">{who}</span> : null}
        </span>
      </div>
    </aside>
  );
}

/** Settings layout: the nine-group sidebar beside the page; a select on small screens. "/" opens search, Esc leaves Settings. */
export function SettingsShell({ tenant, children }: { tenant: string; children: ReactNode }) {
  const t = useTranslations('settingsNav');
  const tr = useTranslations();
  const pathname = usePathname();
  const router = useRouter();
  const label = usePageLabel();
  const all = useSettingsPages(tenant);
  const flags = useSettingsFlags();
  const groups = useMemo(() => groupSettingsPages(all, flags), [all, flags]);
  const current = groups.flatMap((g) => g.pages).filter((p) => isActive(pathname, p.href(tenant), p.match)).sort((a, b) => b.href(tenant).length - a.href(tenant).length)[0];
  const [searching, setSearching] = useState(false);
  const routerRef = useRef(router);
  routerRef.current = router;

  useEffect(() => {
    const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName));
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/' && !typing(e.target)) { e.preventDefault(); setSearching(true); }
      // Esc leaves Settings only when nothing else (a dialog, a menu, a field) is using it.
      if (e.key === 'Escape' && !typing(e.target) && !document.querySelector('[role="dialog"],[role="menu"],[role="listbox"]')) routerRef.current.push(`/${tenant}`);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tenant]);

  return (
    <SettingsCtx.Provider value={{ groups, current, openSearch: () => setSearching(true) }}>
      <div className="flex h-full min-h-0 flex-col md:flex-row" data-settings-shell>
        <div className="border-b border-border p-3 md:hidden">
          <Select
            aria-label={t('title')}
            value={current?.id ?? ''} placeholder={t('title')}
            onValueChange={(id) => { const p = groups.flatMap((g) => g.pages).find((x) => x.id === id); if (p) router.push(p.href(tenant)); }}
            options={groups.flatMap((g) => g.pages.map((p) => ({ value: p.id, label: `${tr(g.labelKey)} / ${label(p)}` })))}
          />
        </div>
        <YouAttention />
        <SettingsAside tenant={tenant} groups={groups} current={current} openSearch={() => setSearching(true)} />
        <div className="min-w-0 flex-1 overflow-auto">{children}</div>
      </div>
      <SettingsSearchDialog tenant={tenant} groups={groups} open={searching} onClose={() => setSearching(false)} />
    </SettingsCtx.Provider>
  );
}
