'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useMemo, type ReactNode } from 'react';
import { cn, getIcon, Select } from '@kasuwa/ui';
import { isActive } from '@/shell/sidebar';
import { groupSettingsPages, useSettingsPages, type SettingsPage } from './registry';
import { useSettingsFlags } from './use-flags';

function usePageLabel() {
  const t = useTranslations();
  return (p: Pick<SettingsPage, 'label' | 'labelKey' | 'id'>) => (p.labelKey ? t(p.labelKey) : (p.label ?? p.id));
}

/** Grouped settings drawer (User / Workspace / Other) beside the page; a select on small screens. */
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

  return (
    <div className="flex min-h-full flex-col md:flex-row">
      <div className="border-b border-border p-3 md:hidden">
        <Select
          aria-label={t('title')}
          value={current?.id ?? ''}
          onValueChange={(id) => { const p = groups.flatMap((g) => g.pages).find((x) => x.id === id); if (p) router.push(p.href(tenant)); }}
          options={groups.flatMap((g) => g.pages.map((p) => ({ value: p.id, label: `${tr(g.labelKey)} / ${label(p)}` })))}
        />
      </div>
      <nav aria-label={t('title')} className="hidden w-56 shrink-0 flex-col gap-4 overflow-y-auto border-r border-border bg-bg-subtle p-3 md:flex">
        {groups.map((g) => (
          <div key={g.group} className="flex flex-col gap-0.5" data-group={g.group}>
            <div className="px-2 pb-0.5 text-xs font-medium text-fg-subtle uppercase">{tr(g.labelKey)}</div>
            {g.pages.map((p) => {
              const I = typeof p.icon === 'function' ? p.icon : getIcon(p.icon as string | undefined);
              const active = current?.id === p.id;
              return (
                <Link
                  key={p.id}
                  href={p.href(tenant)}
                  aria-current={active ? 'page' : undefined}
                  className={cn('flex h-7 items-center gap-2 rounded px-2 text-base text-fg-muted hover:bg-surface-active hover:text-fg', active && 'bg-primary-subtle font-medium text-primary-fg hover:bg-primary-subtle')}
                >
                  <I size={16} className="shrink-0" aria-hidden />
                  <span className="flex-1 truncate">{label(p)}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
