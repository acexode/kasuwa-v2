'use client';

import { useTranslations } from 'next-intl';
import { Skeleton } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { renderValue } from './render-value';
import { useObjectMeta, useRecord } from './use-object';
import { LoadError } from '@/shell/load-error';

/** PLACEHOLDER read-only field list, shared by the side panel and the full record page. */
export function RecordView({ object, id }: { object: string; id: string }) {
  const t = useTranslations('objects');
  const fmt = useFormat();
  const meta = useObjectMeta(object);
  const rec = useRecord(object, id);
  if (meta.error || rec.error) return <LoadError error={meta.error ?? rec.error} onRetry={() => { void meta.refetch(); void rec.refetch(); }} variant="page" />;
  if (meta.isPending || rec.isPending || !meta.data) {
    return <div className="flex flex-col gap-3 p-4" aria-busy>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-5 w-full" />)}</div>;
  }
  return (
    <dl className="grid grid-cols-[minmax(7rem,1fr)_2fr] gap-x-4 gap-y-2 p-4 text-base" aria-label={t('fields')}>
      {meta.data.fields.map((f) => (
        <div key={f.id} className="contents">
          <dt className="text-fg-muted">{f.label}</dt>
          <dd className="min-w-0 break-words">{renderValue(f, rec.data?.[f.apiName], fmt)}</dd>
        </div>
      ))}
    </dl>
  );
}
