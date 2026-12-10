'use client';

import { useTranslations } from 'next-intl';
import { FilterChip } from '@/features/relay/relay-ui';
import { useTimelineTypes } from './use-timeline-types';

/** Narrows a record's timeline to one kind of event (call completed, email sent, document sent...). Hidden when the types cannot be loaded. */
export function TimelineTypeFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useTranslations('w24d.timeline');
  const types = useTimelineTypes();
  if (!types.data?.length) return null;
  return <FilterChip label={t('eventType')} idle={t('eventType')} value={value} onChange={onChange} anyLabel={t('anyEvent')} prefix={false} options={types.data.map((x) => ({ value: x.name, label: x.label }))} />;
}
