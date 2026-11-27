'use client';

import { Ellipsis, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Avatar, cn, getIcon, Input, Sheet, type MenuItem } from '@kasuwa/ui';
import { useAuth } from '@/lib/auth';
import type { RailHub } from '@/navigation/hubs';
import { toggleHubFolded, useFoldedHubs } from '@/navigation/shell-prefs';
import { openCommandMenu } from './command-menu-state';
import type { NavItem } from './registry/nav';
import { isActive, RailCount, useNavLabel, useRailModel } from './sidebar';
import { useAccountItems } from './user-menu';

const iconOf = (item: NavItem) => (typeof item.icon === 'function' ? item.icon : getIcon(item.icon as string | undefined));

/** Under 768px: bottom bar (Today, Conversations, Search, My work, More); More opens every hub. */
export function MobileNav({ tenant }: { tenant: string }) {
  const t = useTranslations('shell');
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const label = useNavLabel();
  const model = useRailModel(tenant);
  const [today, inbox, work] = ['home', 'inbox', 'my-work'].map((id) => model.pinned.find((i) => i.id === id));
  const cell = 'relative flex h-full flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium text-slate outline-none focus-visible:bg-seg-track';
  const link = (i: NavItem | undefined) => {
    if (!i) return null;
    const href = i.href(tenant);
    const active = isActive(pathname, href, i.match);
    const I = iconOf(i);
    return (
      <Link key={i.id} href={href} aria-current={active ? 'page' : undefined} className={cn(cell, active && 'text-jade-text')}>
        <span className="relative"><I size={20} aria-hidden />
          {i.badge ? <span className={cn('absolute -top-1.5 left-3 min-w-4 rounded-full px-1 text-center text-xs font-semibold tabular-nums', i.attention ? 'bg-champagne-tint text-champagne-text' : 'bg-seg-track text-slate-strong')}>{i.badge}</span> : null}
        </span>
        <span className="max-w-full truncate px-1">{label(i)}</span>
      </Link>
    );
  };
  return (
    <>
      <nav aria-label={t('mobileNav')} className="fixed inset-x-0 bottom-0 z-sidebar flex h-14 border-t border-divider bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
        {link(today)}
        {link(inbox)}
        <button type="button" className={cell} onClick={openCommandMenu}><Search size={20} aria-hidden />{t('search')}</button>
        {link(work)}
        <button type="button" className={cn(cell, open && 'text-jade-text')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          <Ellipsis size={20} aria-hidden />{t('more')}
        </button>
      </nav>
      <MoreSheet tenant={tenant} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** The account menu, flattened: submenus (theme, density, language) become a heading and their options. */
function renderAccount(items: MenuItem[], row: string, close: () => void) {
  return items.map((i, n) => {
    if ('type' in i && i.type === 'label') return null;
    if ('type' in i && i.type === 'separator') return <hr key={n} className="my-1 border-divider" />;
    const item = i as Exclude<MenuItem, { type: 'separator' } | { type: 'label'; label: string }>;
    if (item.children) {
      return (
        <div key={n} className="flex flex-col">
          <span className="px-3 pt-2 pb-1 text-xs font-medium tracking-[0.12em] text-slate uppercase">{item.label}</span>
          {renderAccount(item.children, row, close)}
        </div>
      );
    }
    return (
      <button key={n} type="button" className={row} onClick={() => { item.onSelect?.(); close(); }}>
        {item.icon}<span>{item.label}</span>
      </button>
    );
  });
}

function MoreSheet({ tenant, open, onOpenChange }: { tenant: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('shell');
  const tn = useTranslations();
  const label = useNavLabel();
  const pathname = usePathname();
  const model = useRailModel(tenant);
  const folded = useFoldedHubs();
  const { state } = useAuth();
  const [q, setQ] = useState('');
  const items = useAccountItems();
  const user = state.me?.user;
  const needle = q.trim().toLowerCase();
  const fav: RailHub[] = model.favourites.length ? [{ id: 'favourites', labelKey: 'shell.favourites', items: model.favourites }] : [];
  const groups = [...fav, ...model.hubs]
    .map((h) => ({ h, name: h.labelKey ? tn(h.labelKey) : (h.label ?? ''), shown: h.items.filter((i) => !needle || label(i).toLowerCase().includes(needle)) }))
    .filter((g) => g.shown.length > 0);
  const row = 'flex h-11 items-center gap-3 rounded-menu px-3 text-md font-medium text-ink outline-none hover:bg-seg-track focus-visible:bg-seg-track';
  const close = () => onOpenChange(false);
  const lines = (list: NavItem[]) => list.map((i) => {
    const I = iconOf(i);
    const href = i.href(tenant);
    return (
      <Link key={i.id} href={href} onClick={close} aria-current={isActive(pathname, href, i.match) ? 'page' : undefined} className={cn(row, 'aria-[current=page]:bg-jade-tint aria-[current=page]:text-jade-text')}>
        <I size={18} className="text-slate" aria-hidden /><span className="min-w-0 flex-1 truncate">{label(i)}</span><RailCount item={{ ...i, attention: false }} />
      </Link>
    );
  });
  return (
    <Sheet open={open} onOpenChange={onOpenChange} side="left" title={t('allHubs')} closeLabel={t('done')} className="max-w-sm">
      <div className="flex flex-col gap-2 p-3">
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('searchHubs')} aria-label={t('searchHubs')} />
        {groups.map(({ h, name, shown }) => {
          const isFolded = !needle && folded.includes(h.id);
          return (
            <section key={h.id} aria-label={name} className="flex flex-col">
              <button type="button" aria-expanded={!isFolded} onClick={() => toggleHubFolded(h.id)} className="flex h-8 items-center px-3 text-xs font-medium tracking-[0.12em] text-slate uppercase">{name}</button>
              {!isFolded && lines(shown)}
            </section>
          );
        })}
        {!needle && <nav aria-label={t('more')} className="flex flex-col border-t border-divider pt-2">{lines(model.bottom)}</nav>}
        <div className="mt-2 flex items-center gap-3 rounded-card bg-surface-sunken p-3">
          <Avatar name={user?.name || user?.email || '?'} size="md" />
          <span className="min-w-0 flex-1"><span className="block truncate text-md font-medium text-ink">{user?.name || user?.email}</span><span className="block truncate text-sm text-slate">{user?.email}</span></span>
        </div>
        <div className="flex flex-col">{renderAccount(items, row, close)}</div>
      </div>
    </Sheet>
  );
}
