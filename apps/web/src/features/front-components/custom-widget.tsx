'use client';

import { useTranslations } from 'next-intl';
import { Banner } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { FrontComponentHost } from './front-component-host';

/**
 * CUSTOM widget backed by an installed app's front component.
 * Config: `installationId` and `componentId` (a manifest `frontComponentUniversalId` is accepted as `componentId`).
 * The component receives the record as props.
 */
export function FrontComponentWidget({ widget, object, recordId, record, editing }: WidgetProps) {
  const t = useTranslations('recordPage.layout');
  const installationId = String(widget.config.installationId ?? '');
  const componentId = String(widget.config.componentId ?? widget.config.frontComponentUniversalId ?? '');
  if (!installationId || !componentId) return <Banner tone="info">{t('customNeedsComponent')}</Banner>;
  // While editing the layout a placeholder avoids running app code inside the editor.
  if (editing) return <p className="text-sm text-fg-muted">{t('customEditing', { name: componentId })}</p>;
  return <FrontComponentHost installationId={installationId} componentId={componentId} props={{ object, recordId, record }} />;
}
