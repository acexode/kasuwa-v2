'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { SearchIcon } from '@kasuwa/ui';
import { useAuth } from '@/lib/auth';
import { SettingsPage } from '../chrome';
import { useSettingsNav } from '../nav/settings-shell';

/** Settings home: a search field and the pages of every group, one column of links per group. */
export function SettingsHome() {
  const t = useTranslations('settingsNav');
  const tr = useTranslations();
  const { tenant } = useParams<{ tenant: string }>();
  const nav = useSettingsNav();
  const { state } = useAuth();
  const workspace = state.me?.memberships.find((m) => m.slug === tenant)?.name ?? tenant;
  const groups = nav?.groups ?? [];
  const count = groups.reduce((n, g) => n + g.pages.length, 0);
  return (
    <SettingsPage title={t('title')} description={t('homeSub', { workspace, count, groups: groups.length })} wide>
      <div className="flex flex-col gap-6 pt-1">
        <button
          type="button"
          onClick={nav?.openSearch}
          className="flex h-[52px] items-center gap-3 rounded-control bg-surface px-4 text-left text-base text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]"
        >
          <SearchIcon size={18} />
          {t('searchPages', { count })}
          <span className="ml-auto rounded-[4px] border border-ring-control px-1 font-mono text-[11px] whitespace-nowrap text-slate">/</span>
        </button>
        <div className="grid grid-cols-3 gap-px border-y border-divider bg-divider max-xl:grid-cols-2 max-md:grid-cols-1">
          {groups.map((g) => (
            <section key={g.group} className="flex flex-col gap-1 bg-surface px-6 pb-[22px] pt-5">
              <h2 className="m-0 text-base font-semibold">{tr(g.labelKey)}</h2>
              <p className="m-0 mb-1.5 text-[13px] text-slate">{g.group === 'workspace' ? t('workspaceOf', { workspace }) : tr(g.descKey)}</p>
              {g.pages.map((p) => (
                <Link key={p.id} href={p.href(tenant)} className="flex flex-col gap-px py-1.5 text-fg no-underline hover:text-jade-text">
                  <span className="text-sm font-medium">{p.labelKey ? tr(p.labelKey) : (p.label ?? p.id)}</span>
                  {tr.has(`settingsNav.desc.${p.id}`) && <span className="text-[12.5px] text-slate">{tr(`settingsNav.desc.${p.id}`)}</span>}
                </Link>
              ))}
            </section>
          ))}
        </div>
      </div>
    </SettingsPage>
  );
}
