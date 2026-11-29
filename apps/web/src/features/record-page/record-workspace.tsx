'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@kasuwa/ui';
import type { WidgetContext } from '@/features/layouts/widget-grid';
import { ActivityPane } from './activity-pane';
import { Facts } from './facts';
import { RelationSections } from './record-fields';
import { rpCard } from './rp-ui';

/** Default record layout: facts (300px) | activity | context (290px). Below `lg` the columns stack, activity first. `stacked` is the side-panel form. */
export function RecordWorkspace({ ctx, recordLabel, stacked }: { ctx: WidgetContext; recordLabel: string; stacked?: boolean }) {
  const t = useTranslations('recordPage.ws');
  const deleted = !!ctx.record.deletedAt;
  return (
    <div className={cn('grid items-start', stacked ? 'grid-cols-1' : 'grid-cols-[300px_minmax(0,1fr)_340px] max-lg:grid-cols-1 md:gap-5')} data-testid="record-workspace">
      <aside aria-label={t('factsLabel')} className={cn('min-w-0 pb-6 pt-1', stacked ? 'order-1 px-0' : cn('max-lg:order-2 max-md:px-4 md:pb-5 md:pt-5', rpCard))}>
        {!stacked && <div className="mb-2 hidden items-center justify-between md:flex"><span className="text-[16px] font-semibold">{t('details')}</span></div>}
        <Facts object={ctx.object} objectMeta={ctx.objectMeta} recordId={ctx.recordId} record={ctx.record} readOnly={deleted} compact={stacked} />
      </aside>
      <div className={cn('min-w-0', stacked ? 'order-2' : 'max-lg:order-1')}>
        <ActivityPane ctx={ctx} readOnly={deleted} recordLabel={recordLabel} stacked={stacked} />
      </div>
      <aside aria-label={t('contextLabel')} className={cn('min-w-0 pb-6 pt-1', stacked ? 'order-3 px-4' : cn('max-lg:order-3 max-md:px-4 md:pb-5 md:pt-5', rpCard))}>
        <RelationSections object={ctx.object} recordId={ctx.recordId} />
      </aside>
    </div>
  );
}
