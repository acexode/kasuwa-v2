'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner } from '@kasuwa/ui';
import { RichEditor } from '@/features/activities/rich-editor-lazy';
import type { RichDoc } from '@/features/activities/api';
import type { WidgetProps } from './types';

/** RICH_TEXT: static formatted text authored in the layout (`config.doc`). Read-only on the record page. */
export function RichTextWidget({ widget }: WidgetProps) {
  const t = useTranslations('recordPage.layout');
  const doc = (widget.config.doc as RichDoc | undefined) ?? null;
  if (!doc) return <p className="text-sm text-fg-muted">{t('richTextEmpty')}</p>;
  return <RichEditor value={doc} editable={false} ariaLabel={widget.title || t('widgetTypes.RICH_TEXT')} className="border-0" allowImages={false} />;
}

const SAFE_URL = /^https:\/\//i;

/** IFRAME: embeds `config.url` (https only) in a sandbox. `{{id}}` in the URL is replaced with the record id. */
export function IframeWidget({ widget, recordId }: WidgetProps) {
  const t = useTranslations('recordPage.layout');
  const [failed, setFailed] = useState(false);
  const raw = String(widget.config.url ?? '');
  const url = raw.replace('{{id}}', encodeURIComponent(recordId));
  if (!SAFE_URL.test(url)) return <Banner tone="info">{t('iframeNeedsUrl')}</Banner>;
  if (failed) return <Banner tone="warning">{t('iframeFailed')}</Banner>;
  return (
    <iframe
      src={url}
      title={widget.title || t('widgetTypes.IFRAME')}
      sandbox="allow-scripts allow-forms allow-popups"
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      style={{ height: `${Math.max(2, widget.grid.h) * 48}px` }}
      className="w-full border-0"
    />
  );
}
