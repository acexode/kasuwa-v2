'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Field, Input, Textarea } from '@kasuwa/ui';
import { updateWidget, useEditorState } from './editor-state';
import { getWidgetMeta } from './widget-registry';

/** Side-panel page `layouts.widget-config`: edits one widget of the layout draft. */
export default function WidgetConfigPanel({ widgetId }: { widgetId: string }) {
  const t = useTranslations('recordPage.layout');
  const { draft } = useEditorState();
  const widget = draft?.tabs.flatMap((x) => x.widgets).find((w) => w.id === widgetId);
  const [condError, setCondError] = useState<string | null>(null);
  const [condText, setCondText] = useState<string | null>(null);
  if (!widget) return <Banner tone="info" className="m-4">{t('widgetGone')}</Banner>;
  const meta = getWidgetMeta(widget.type);
  const keys = [...(meta?.configKeys ?? []), ...(widget.type === 'IFRAME' ? ['url'] : []), ...(widget.type === 'FIELD' ? ['fieldApiName'] : []), ...(widget.type === 'CUSTOM' ? ['component', 'installationId', 'componentId'] : [])];

  return (
    <div className="flex flex-col gap-4 p-4">
      <Field label={t('widgetTitle')}>
        {(id) => <Input id={id} value={widget.title} onChange={(e) => updateWidget(widget.id, { title: e.target.value })} />}
      </Field>
      {[...new Set(keys)].map((k) => (
        <Field key={k} label={t(`configKeys.${k}`)}>
          {(id) => <Input id={id} value={String(widget.config[k] ?? '')} onChange={(e) => updateWidget(widget.id, { config: { ...widget.config, [k]: e.target.value } })} />}
        </Field>
      ))}
      <Field label={t('conditionalDisplay')} hint={t('conditionalHint')} error={condError ?? undefined}>
        {(id) => (
          <Textarea
            id={id}
            rows={4}
            className="font-mono"
            value={condText ?? (widget.conditionalDisplay ? JSON.stringify(widget.conditionalDisplay, null, 2) : '')}
            onChange={(e) => {
              setCondText(e.target.value);
              if (!e.target.value.trim()) {
                setCondError(null);
                return updateWidget(widget.id, { conditionalDisplay: null });
              }
              try {
                const parsed = JSON.parse(e.target.value) as unknown;
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('object');
                setCondError(null);
                updateWidget(widget.id, { conditionalDisplay: parsed as Record<string, unknown> });
              } catch {
                setCondError(t('conditionalInvalid'));
              }
            }}
          />
        )}
      </Field>
    </div>
  );
}
