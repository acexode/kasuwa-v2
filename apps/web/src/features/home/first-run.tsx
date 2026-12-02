'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Button, CheckIcon, cn } from '@kasuwa/ui';
import { useMembers } from '@/features/activities/api';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import type { TodayData } from './today-data';

type Setup = { skipped: string[]; all: boolean };
const key = (tenant: string) => `kasuwa.setup.${tenant}`;

/** Which setup steps the user skipped, kept on this device per workspace. */
export function useSetupLocal(tenant: string) {
  const [s, setS] = useState<Setup>({ skipped: [], all: false });
  useEffect(() => {
    try { setS({ skipped: [], all: false, ...(JSON.parse(localStorage.getItem(key(tenant)) ?? 'null') as Partial<Setup> | null) }); } catch { /* storage blocked */ }
  }, [tenant]);
  const commit = useCallback((fn: (c: Setup) => Setup) => {
    setS((cur) => {
      const next = fn(cur);
      try { localStorage.setItem(key(tenant), JSON.stringify(next)); } catch { /* storage blocked */ }
      return next;
    });
  }, [tenant]);
  return {
    skipped: s.skipped,
    all: s.all,
    skip: (id: string) => commit((c) => ({ ...c, skipped: [...new Set([...c.skipped, id])] })),
    restore: (id: string) => commit((c) => ({ ...c, skipped: c.skipped.filter((x) => x !== id) })),
    skipAll: () => commit((c) => ({ ...c, all: true })),
  };
}

type Step = { id: string; done: boolean; title: string; time?: string; body: string; note?: string; action: string; href: string; primary?: boolean; status?: string };

/** First-run checklist on Today: progress strip, the steps, and what Today turns into. */
export function FirstRun({ tenant, data, name }: { tenant: string; data: TodayData; name: string | undefined }) {
  const t = useTranslations('home.firstRun');
  const locale = useLocale();
  const { state } = useAuth();
  const members = useMembers();
  const setup = useSetupLocal(tenant);
  const channels = useQuery({
    queryKey: qk(getTenant(), 'today', 'channels'),
    retry: false,
    queryFn: async () => (await api.get<{ data: { id: string }[] }>('/channels/accounts')).data,
  });
  const workspace = state.me?.memberships.find((m) => m.slug === tenant)?.name ?? tenant;
  const connected = (channels.data?.length ?? 0) > 0;
  const imported = data.peopleCount > 0;
  const invited = (members.data?.length ?? 0) > 1;
  const steps: Step[] = [
    { id: 'workspace', done: true, title: t('workspace.title'), body: t('workspace.body', { tenant }), action: '', href: '' },
    { id: 'whatsapp', done: connected, title: t('connect.title'), time: t('connect.time'), body: t('connect.body'), note: t('connect.note'), action: t('connect.action'), href: `/${tenant}/settings/channels`, primary: true },
    { id: 'contacts', done: imported, title: t('import.title'), time: t('import.time'), body: t('import.body'), action: t('import.action'), href: `/${tenant}/objects/person/import`, status: imported ? t('import.done', { count: data.peopleCount }) : undefined },
    { id: 'pipeline', done: false, title: t('pipeline.title'), time: t('pipeline.time'), body: t('pipeline.body'), action: t('pipeline.action'), href: `/${tenant}/pipelines` },
    { id: 'team', done: invited, title: t('invite.title'), time: t('invite.time'), body: t('invite.body'), action: t('invite.action'), href: `/${tenant}/settings/members`, status: invited ? t('invite.status', { count: Math.max(0, (members.data?.length ?? 1) - 1) }) : undefined },
  ];
  const done = steps.filter((s) => s.done).length;
  const current = steps.findIndex((s) => !s.done && !setup.skipped.includes(s.id));
  const date = userDateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()).toUpperCase();
  const label = (s: Step, i: number) => `${i + 1} · ${t(`steps.${s.id}`)}`;

  return (
    <div className="flex w-full flex-col" data-layout="firstRun">
      <BreadcrumbSlot>
        <span className="flex items-center gap-2 text-[13.5px]">
          <Link href={`/${tenant}`} className="text-slate-strong no-underline">{t('crumbToday')}</Link>
          <span aria-hidden className="text-text-disabled">/</span>
          <span aria-current="page" className="font-medium">{t('crumbSetUp')}</span>
        </span>
      </BreadcrumbSlot>
      <div className="flex items-end gap-4 border-b border-ring px-8 pb-4 pt-[18px] max-sm:flex-col max-sm:items-stretch max-sm:px-4">
        <nav aria-label={t('progress')} className="flex flex-1 gap-1.5">
          {steps.map((s, i) => {
            const cur = i === current;
            return (
              <span key={s.id} className="flex flex-1 flex-col gap-1.5">
                <span className="flex h-1 items-end">
                  <span className={cn('block w-full rounded-[1px]', cur ? 'h-1 bg-jade' : s.done ? 'h-0.5 bg-slate-strong' : 'h-0.5 bg-ring-control')} />
                </span>
                <span className="inline-flex items-center gap-1 text-[12.5px]">
                  {s.done && <CheckIcon size={12} strokeWidth={2.4} className="text-slate" />}
                  <span className={cur ? 'font-semibold text-fg' : 'font-medium text-slate'}>{label(s, i)}</span>
                </span>
              </span>
            );
          })}
        </nav>
        <button type="button" onClick={setup.skipAll} className="whitespace-nowrap text-[13.5px] text-slate-strong hover:underline">{t('skipAll')}</button>
      </div>
      <div className="grid grid-cols-[minmax(0,720px)_320px] gap-12 px-8 pb-10 pt-8 max-lg:grid-cols-1 max-lg:gap-8 max-sm:px-4">
        <div>
          <span className="text-xs font-medium tracking-[0.06em] text-champagne-text">{date}{name ? ` · ${t('welcome', { name: name.toUpperCase() })}` : ''}</span>
          <h1 className="mb-1.5 mt-2 text-[length:var(--k-type-display,32px)] font-semibold leading-[1.15] tracking-[-0.025em] max-sm:text-2xl">{t('headline', { workspace })}</h1>
          <p className="m-0 mb-2 text-[15px] text-slate-strong">{t('intro')}</p>
          <ol className="m-0 list-none p-0">
            {steps.map((s, i) => {
              const skipped = setup.skipped.includes(s.id);
              const cur = i === current;
              return (
                <li key={s.id} className={cn('grid grid-cols-[28px_minmax(0,1fr)_auto_auto] items-center gap-4 border-b border-divider py-5 max-sm:grid-cols-[28px_minmax(0,1fr)]', (s.done || skipped) && 'opacity-75')}>
                  {s.done ? (
                    <span aria-hidden className="flex size-7 flex-none items-center justify-center rounded-full bg-jade text-fg-on-primary"><CheckIcon size={15} strokeWidth={2.6} /></span>
                  ) : (
                    <span aria-hidden className={cn('flex size-7 flex-none items-center justify-center rounded-full text-[13px]', cur ? 'font-bold text-jade-deep shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'font-semibold text-slate shadow-[inset_0_0_0_1.5px_var(--k-text-disabled)]')}>{i + 1}</span>
                  )}
                  <div className="flex flex-col gap-1">
                    <span className="flex items-baseline gap-2.5">
                      <span className="text-base font-semibold">{s.title}</span>
                      {s.time && !s.done && <span className="text-[12.5px] text-slate">{s.time}</span>}
                    </span>
                    <span className="text-sm leading-normal text-slate-strong">{s.body}</span>
                    {cur && s.note && <span className="text-[13px] text-slate-strong">{s.note}</span>}
                    {s.status && <span className="text-[13px] text-slate-strong">{s.status}</span>}
                  </div>
                  {s.done ? (
                    <span className="text-[13.5px] text-slate max-sm:hidden">{t('done')}</span>
                  ) : skipped ? (
                    <button type="button" onClick={() => setup.restore(s.id)} className="whitespace-nowrap text-[13px] text-slate hover:underline">{t('skipped')}</button>
                  ) : (
                    <>
                      <Link href={s.href} className="max-sm:col-start-2"><Button variant={cur ? 'primary' : 'secondary'} className={cn('!h-[38px] !rounded-nav', cur ? '!px-4 !text-sm' : '!text-[13.5px] font-medium')}>{s.action}</Button></Link>
                      <button type="button" onClick={() => setup.skip(s.id)} className="whitespace-nowrap text-[13px] text-slate hover:underline max-sm:hidden">{t('skip')}</button>
                    </>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
        <aside className="flex flex-col gap-[22px] pt-[38px] max-lg:pt-0">
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{t('ofDone', { done, total: steps.length })}</span>
            <span className="block h-1 rounded-sm bg-divider"><span className="block h-full rounded-sm bg-jade" style={{ width: `${(done / steps.length) * 100}%` }} /></span>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{t('whenDone')}</span>
            <span className="text-sm leading-[1.55] text-slate-strong">{t('whenDoneBody')}</span>
          </div>
        </aside>
      </div>
    </div>
  );
}
