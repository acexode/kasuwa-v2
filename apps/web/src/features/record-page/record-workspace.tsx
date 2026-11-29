'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@kasuwa/ui';
import type { WidgetContext } from '@/features/layouts/widget-grid';
import { ActivityPane } from './activity-pane';
import { Facts } from './facts';
import { RelationSections } from './record-fields';

/** Default record layout: facts (300px) | activity | context (290px). Below `lg` the columns stack, activity first. `stacked` is the side-panel form. */
export function RecordWorkspace({ ctx, recordLabel, stacked }: { ctx: WidgetContext; recordLabel: string; stacked?: boolean }) {
  const t = useTranslations('recordPage.ws');
  const deleted = !!ctx.record.deletedAt;
  return (
    <div className={cn('grid items-start', stacked ? 'grid-cols-1' : 'grid-cols-[300px_minmax(0,1fr)_290px] max-lg:grid-cols-1')} data-testid="record-workspace">
      <aside aria-label={t('factsLabel')} className={cn('min-w-0 pb-6 pt-1', stacked ? 'order-1 px-0' : 'border-r border-ring pl-7 pr-6 max-lg:order-2 max-lg:border-r-0 max-lg:px-4 lg:min-h-[900px]')}>
        <Facts object={ctx.object} objectMeta={ctx.objectMeta} recordId={ctx.recordId} record={ctx.record} readOnly={deleted} compact={stacked} />
      </aside>
      <div className={cn('min-w-0', stacked ? 'order-2' : 'max-lg:order-1')}>
        <ActivityPane ctx={ctx} readOnly={deleted} recordLabel={recordLabel} />
      </div>
      <aside aria-label={t('contextLabel')} className={cn('min-w-0 pb-6 pt-1', stacked ? 'order-3 px-4' : 'border-l border-ring px-6 max-lg:order-3 max-lg:border-l-0 max-lg:px-4 lg:min-h-[900px]')}>
        <RelationSections object={ctx.object} recordId={ctx.recordId} />
      </aside>
    </div>
  );
}
