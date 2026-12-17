'use client';

import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { cn } from '@kasuwa/ui';
import type { WidgetContext } from '@/features/layouts/widget-grid';
import { ActivityPane } from './activity-pane';
import { Facts } from './facts';
import { RelationSections } from './record-fields';
import { RecordSideTools } from './record-side-tools';
import { rpCard } from './rp-ui';
import { RecordApprovalCard } from '@/features/w24d/records/record-approval-card';

// Contact and company extras only render for those objects, so they load on demand.
const ContactAside = dynamic(() => import('./contact-aside').then((m) => m.ContactAside), { ssr: false });
const ContactDetails = dynamic(() => import('./contact-details').then((m) => m.ContactDetails), { ssr: false });
const EntitlementsCard = dynamic(() => import('@/features/service/entitlements-card').then((m) => m.EntitlementsCard), { ssr: false });

/** Default record layout: facts (300px) | activity | context (290px). Below `lg` the columns stack, activity first. `stacked` is the side-panel form. */
export function RecordWorkspace({ ctx, recordLabel, stacked, layoutName }: { ctx: WidgetContext; recordLabel: string; stacked?: boolean; layoutName?: string | null }) {
  const t = useTranslations('recordPage.ws');
  const deleted = !!ctx.record.deletedAt;
  // The contact page has its own details and context columns; the side panel and other objects keep the generic ones.
  const contact = ctx.object === 'person' && !stacked && !deleted;
  return (
    <div className={cn('grid items-start', stacked ? 'grid-cols-1' : 'grid-cols-[300px_minmax(0,1fr)_340px] max-lg:grid-cols-1 md:gap-5')} data-testid="record-workspace">
      <aside aria-label={t('factsLabel')} className={cn('min-w-0 pb-6 pt-1', stacked ? 'order-1 px-0' : cn('max-lg:order-2 max-md:px-4 md:pb-5 md:pt-5', rpCard))}>
        {contact ? <ContactDetails objectMeta={ctx.objectMeta} recordId={ctx.recordId} record={ctx.record} layoutName={layoutName ?? null} readOnly={deleted} /> : (
          <>
            {!stacked && <div className="mb-2 hidden items-center justify-between md:flex"><span className="text-[16px] font-semibold">{t('details')}</span></div>}
            <Facts object={ctx.object} objectMeta={ctx.objectMeta} recordId={ctx.recordId} record={ctx.record} readOnly={deleted} compact={stacked} />
          </>
        )}
      </aside>
      <div className={cn('min-w-0', stacked ? 'order-2' : 'max-lg:order-1')}>
        <ActivityPane ctx={ctx} readOnly={deleted} recordLabel={recordLabel} stacked={stacked} />
      </div>
      <aside aria-label={t('contextLabel')} className={cn('min-w-0 pb-6 pt-1', stacked ? 'order-3 px-4' : cn('max-lg:order-3 max-md:px-4 md:pb-5 md:pt-5', rpCard))}>
        {ctx.object === 'company' && !stacked && !deleted && <EntitlementsCard companyId={ctx.recordId} variant="aside" />}
        {contact ? <ContactAside personId={ctx.recordId} name={recordLabel} /> : <><RecordApprovalCard object={ctx.object} recordId={ctx.recordId} readOnly={deleted} /><RecordSideTools object={ctx.object} recordId={ctx.recordId} record={ctx.record} name={recordLabel} /><RelationSections object={ctx.object} recordId={ctx.recordId} hide={ctx.object === 'opportunity' ? ['opportunitySplit'] : undefined} /></>}
      </aside>
    </div>
  );
}
