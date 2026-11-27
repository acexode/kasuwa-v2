'use client';

import { useTranslations } from 'next-intl';
import { Skeleton, Tag } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { useFormat } from '@/lib/preferences';
import { useGet } from './hooks';
import type { HistoryRow } from './types';

/** Record-page widget: calls linked to this contact, account, opportunity, lead or ticket. */
export function CallHistoryWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('telephony');
  const f = useFormat();
  const h = useGet<HistoryRow[]>(editing ? null : `/telephony/history/${object}/${recordId}`);
  if (editing) return <p className="text-sm text-fg-muted">{t('history.title')}</p>;
  if (h.isLoading) return <Skeleton className="h-16" />;
  if (!h.data?.length) return <p className="p-2 text-sm text-fg-muted">{t('history.empty')}</p>;
  return (
    <ul className="flex flex-col divide-y divide-border">
      {h.data.map((c) => (
        <li key={c.id} className="flex items-center gap-2 py-1.5 text-sm">
          <Tag color={c.direction === 'INBOUND' ? 'blue' : 'purple'}>{t(`direction.${c.direction}`)}</Tag>
          <span>{(c.direction === 'INBOUND' ? c.fromNumber : c.toNumber) ?? '—'}</span>
          <span className="text-fg-muted">{c.startedAt ? f.relative(c.startedAt) : ''}</span>
          <span className="ml-auto text-fg-muted">{c.dispositionCode ?? t(`status.${c.status}`)}</span>
        </li>
      ))}
    </ul>
  );
}
