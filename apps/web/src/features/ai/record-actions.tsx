'use client';

import { Sparkles, WandSparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@kasuwa/ui';
import { openSidePanel } from '@/shell/registry/side-panels';

/** Header buttons for a record page (S4 mounts these): "Summarise" and "Ask AI". */
export function AiRecordActions({ object, id, label }: { object: string; id: string; label?: string }) {
  const t = useTranslations('ai');
  return (
    <>
      <Button size="sm" variant="secondary" leftIcon={<WandSparkles size={14} />} onClick={() => openSidePanel('ai.summary', { object, id })}>
        {t('summarise')}
      </Button>
      <Button size="sm" variant="secondary" leftIcon={<Sparkles size={14} />} onClick={() => openSidePanel('ai.chat', { record: { object, id, label } })}>
        {t('title')}
      </Button>
    </>
  );
}
