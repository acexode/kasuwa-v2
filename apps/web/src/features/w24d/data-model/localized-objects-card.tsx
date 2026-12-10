'use client';

import { useTranslations } from 'next-intl';
import { Banner, Skeleton } from '@kasuwa/ui';
import { BodyRow, HeadRow, Surface } from '@/features/relay/relay-ui';
import { useLocalizedObjects } from './use-localized-objects';

const COLS = 'minmax(0,1fr) minmax(0,1fr) minmax(0,1fr)';

/** How object names read to someone using the chosen language: the original beside what the workspace translations give. */
export function LocalizedObjectsCard({ locale, language }: { locale: string; language: string }) {
  const t = useTranslations('w24d.localizedObjects');
  const objects = useLocalizedObjects(locale);
  return (
    <section aria-label={t('title', { language })} className="flex flex-col gap-2">
      <h3 className="m-0 text-lg font-semibold">{t('title', { language })}</h3>
      {objects.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
      <Surface>
        <div role="table" aria-label={t('title', { language })}>
          <HeadRow cols={COLS}><span>{t('cols.object')}</span><span>{t('cols.original')}</span><span>{t('cols.translated', { language })}</span></HeadRow>
          {objects.isLoading ? <div className="p-4"><Skeleton className="h-20 w-full" /></div> : null}
          {(objects.data ?? []).map((o) => {
            const same = o.labelPlural === o.source.labelPlural;
            return (
              <BodyRow key={o.id} cols={COLS} min={44}>
                <span className="truncate font-mono text-[12px] text-slate-strong">{o.apiName}</span>
                <span className="truncate text-[14px] text-slate-strong">{o.source.labelSingular} / {o.source.labelPlural}</span>
                <span className={same ? 'truncate text-[14px] text-slate' : 'truncate text-[14px] font-semibold'}>{o.labelSingular} / {o.labelPlural}</span>
              </BodyRow>
            );
          })}
          {objects.data && !objects.data.length ? <p className="m-0 px-5 py-6 text-center text-[13px] text-slate">{t('empty')}</p> : null}
        </div>
      </Surface>
    </section>
  );
}
