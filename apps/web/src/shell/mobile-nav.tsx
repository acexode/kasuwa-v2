'use client';

import { Menu, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { cn, getIcon, Sheet } from '@kasuwa/ui';
import { openCommandMenu } from './command-menu-state';
import { groupNav, useNavState } from './registry/nav';
import { isActive, NavList, TenantSwitcher, UserMenu, useNavLabel } from './sidebar';

/** Under 768px: bottom bar with up to 3 `mobile` nav items + search + menu (full nav in a drawer). */
export function MobileNav({ tenant }: { tenant: string }) {
  const t = useTranslations('shell');
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const label = useNavLabel();
  const items = groupNav(useNavState()).flatMap((g) => g.items).filter((i) => i.mobile).slice(0, 3);
  const cell = 'flex h-full flex-1 flex-col items-center justify-center gap-0.5 text-xs text-fg-muted';
  return (
    <>
      <nav aria-label={t('mobileNav')} className="fixed inset-x-0 bottom-0 z-sidebar flex h-14 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
        {items.map((i) => {
          const href = i.href(tenant);
          const active = isActive(pathname, href, i.match);
          const I = typeof i.icon === 'function' ? i.icon : getIcon(i.icon as string | undefined);
          return (
            <Link key={i.id} href={href} aria-current={active ? 'page' : undefined} className={cn(cell, active && 'font-medium text-primary')}>
              <I size={18} aria-hidden />
              <span className="max-w-full truncate px-1">{label(i)}</span>
            </Link>
          );
        })}
        <button type="button" className={cell} onClick={openCommandMenu}>
          <Search size={18} aria-hidden />
          {t('search')}
        </button>
        <button type="button" className={cell} onClick={() => setOpen(true)}>
          <Menu size={18} aria-hidden />
          {t('menu')}
        </button>
      </nav>
      <Sheet open={open} onOpenChange={setOpen} side="left" title={t('menu')} className="max-w-xs">
        <div className="flex flex-col gap-3 p-3">
          <TenantSwitcher tenant={tenant} />
          <NavList tenant={tenant} onNavigate={() => setOpen(false)} />
          <UserMenu />
        </div>
      </Sheet>
    </>
  );
}
