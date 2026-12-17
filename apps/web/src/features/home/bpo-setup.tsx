'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Button, CheckIcon, cn } from '@kasuwa/ui';
import { setupHref, useSetupHidden, useSetupProgress } from './setup-progress';

/** "Set up your contact centre": the steps in the order they build on each other, with the next one called out. */
export function BpoSetup({ tenant }: { tenant: string }) {
  const t = useTranslations('home.bpoSetup');
  const progress = useSetupProgress(tenant);
  const { hidden, set } = useSetupHidden(tenant);
  const data = progress.data;
  if (!data || data.kind !== 'bpo' || data.steps.length === 0 || hidden) return null;
  const done = data.steps.filter((s) => s.done).length;
  if (done === data.steps.length) return null;
  const next = data.steps.find((s) => !s.done);

  return (
    <section aria-label={t('title')} data-testid="bpo-setup" className="mx-auto flex w-full max-w-[1240px] flex-col gap-4 px-10 pt-6 max-lg:px-6 max-md:px-4">
      <div className="flex flex-col gap-4 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex min-w-[16rem] flex-1 flex-col gap-1">
            <h2 className="m-0 text-[17px] font-semibold text-ink">{t('title')}</h2>
            <p className="m-0 text-[13.5px] text-slate">{t('intro')}</p>
          </div>
          <span className="text-[13px] font-medium text-slate-strong">{t('progress', { done, total: data.steps.length })}</span>
          <Button variant="secondary" size="sm" onClick={() => set(true)}>{t('hide')}</Button>
        </div>
        <div role="progressbar" aria-valuemin={0} aria-valuemax={data.steps.length} aria-valuenow={done} aria-label={t('title')} className="h-1.5 w-full overflow-hidden rounded-full bg-surface-sunken">
          <div className="h-full rounded-full bg-jade transition-[width]" style={{ width: `${(done / data.steps.length) * 100}%` }} />
        </div>
        <ol className="m-0 flex list-none flex-col p-0">
          {data.steps.map((s, i) => {
            const current = s.id === next?.id;
            return (
              <li key={s.id} className={cn('flex items-center gap-3 border-t border-divider py-2.5', i === 0 && 'border-t-0')} aria-current={current ? 'step' : undefined}>
                <span aria-hidden className={cn('flex size-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold', s.done ? 'bg-jade text-white' : current ? 'bg-ink text-white' : 'bg-surface-sunken text-slate-strong')}>
                  {s.done ? <CheckIcon size={14} /> : i + 1}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn('text-[14px] font-medium', s.done ? 'text-slate line-through' : 'text-ink')}>{t(`steps.${s.id}.title`)}</span>
                  {!s.done && <span className="text-[13px] text-slate">{t(`steps.${s.id}.body`)}</span>}
                </span>
                {s.id !== 'workspace' && (
                  <Link href={setupHref(tenant, s.id)} className="no-underline">
                    <Button variant={current ? 'primary' : 'secondary'} size="sm">{s.done ? t('review') : t(`steps.${s.id}.action`)}</Button>
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
