'use client';

import { useTranslations } from 'next-intl';
import { Suspense, type ReactNode } from 'react';
import { Banner, Card, Skeleton } from '@kasuwa/ui';
import type { Filter } from '@kasuwa/shared';
import { evaluateFilter } from '@kasuwa/shared/filter-evaluate';
import type { LayoutTab, WidgetProps } from './types';
import { getWidget } from './widget-registry';

export type WidgetContext = Omit<WidgetProps, 'widget' | 'editing'>;

/** Error boundary-free fallbacks: a widget type nobody registered renders a notice instead of crashing the page. */
export function WidgetBody({ widget, ctx, editing }: { widget: WidgetProps['widget']; ctx: WidgetContext; editing?: boolean }): ReactNode {
  const t = useTranslations('recordPage.layout');
  const Component = getWidget(widget.type, widget.config);
  if (!Component) return <Banner tone="info">{t('unavailableWidget', { type: widget.type })}</Banner>;
  return (
    <Suspense fallback={<Skeleton className="h-24 w-full" />}>
      <Component widget={widget} editing={editing} {...ctx} />
    </Suspense>
  );
}

/** Renders one tab. `vertical` stacks widgets full width; `grid` uses the 12-column positions. */
/** Conditional display is evaluated client side against the loaded record, so inline edits re-evaluate it live. */
export function visibleWidgets(tab: LayoutTab, record: unknown) {
  return tab.widgets.filter((w) => !w.conditionalDisplay || evaluateFilter(w.conditionalDisplay as Filter, record));
}

export function WidgetGrid({ tab, ctx }: { tab: LayoutTab; ctx: WidgetContext }) {
  const vertical = tab.layoutMode === 'vertical';
  return (
    <div className="grid grid-cols-12 gap-3" data-testid="widget-grid">
      {visibleWidgets(tab, ctx.record).map((w) => (
        <Card
          key={w.id}
          className="min-w-0 p-0"
          style={{ gridColumn: `span ${vertical ? 12 : Math.min(12, Math.max(1, w.grid.w))}` }}
          data-widget-type={w.type}
        >
          {w.title && <h3 className="border-b border-border px-3 py-2 text-sm font-medium text-fg-muted">{w.title}</h3>}
          <div className="p-3">
            <WidgetBody widget={w} ctx={ctx} />
          </div>
        </Card>
      ))}
    </div>
  );
}
