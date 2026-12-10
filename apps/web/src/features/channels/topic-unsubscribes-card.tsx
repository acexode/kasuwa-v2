'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState, Skeleton } from '@kasuwa/ui';
import { BodyRow, FilterChip, HeadRow, Surface } from '@/features/relay/relay-ui';
import { CardHead, shortDate } from './ch-ui';
import { useTopicUnsubscribes } from './use-topic-unsubscribes';

const COLS = 'minmax(0,1fr) minmax(0,1fr) 88px';

/** `ad••••@gmail.com`: the same masking the suppression list uses, because these people asked not to be mailed about a topic. */
const mask = (email: string): string => {
  const [local = '', host = ''] = email.split('@');
  return `${local.slice(0, 2)}••••@${host}`;
};

/** Who opted out of one topic (but not of everything), newest first. Sits under the suppression list on Email → Topics. */
export function TopicUnsubscribesCard() {
  const t = useTranslations('w24cMarketing.topicUnsubscribes');
  const locale = useLocale();
  const q = useTopicUnsubscribes();
  const [topic, setTopic] = useState('');
  const all = q.data ?? [];
  const topics = [...new Map(all.map((r) => [r.topic_id, r.topic_name])).entries()].map(([value, label]) => ({ value, label }));
  const rows = all.filter((r) => !topic || r.topic_id === topic);
  return (
    <Surface className="flex flex-col">
      <div className="px-6 py-5">
        <CardHead title={t('title', { count: all.length })} hint={t('hint')} actions={topics.length > 1 ? <FilterChip label={t('topic')} value={topic} onChange={setTopic} anyLabel={t('anyTopic')} options={topics} /> : undefined} />
      </div>
      {q.isPending ? <Skeleton className="m-6 h-20" /> : q.isError ? (
        <p role="alert" className="m-0 border-t border-ring p-6 text-[14px] text-status-critical-text">{t('error')}</p>
      ) : all.length === 0 ? <div className="border-t border-ring p-6"><EmptyState title={t('empty')} description={t('emptyHint')} /></div> : (
        <div role="table" aria-label={t('title', { count: all.length })} className="border-t border-ring">
          <HeadRow cols={COLS}><span>{t('col.address')}</span><span>{t('col.topic')}</span><span>{t('col.since')}</span></HeadRow>
          {rows.map((r) => (
            <BodyRow key={`${r.email}${r.topic_id}`} cols={COLS} className="last:border-b-0">
              <span className="truncate text-ink">{mask(r.email)}</span>
              <span className="truncate text-[14px] text-slate-strong">{r.topic_name}</span>
              <span className="text-[13px] text-slate">{shortDate(r.created_at, locale)}</span>
            </BodyRow>
          ))}
        </div>
      )}
    </Surface>
  );
}
