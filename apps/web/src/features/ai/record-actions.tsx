'use client';

import { useTranslations } from 'next-intl';
import { Button, SparklesIcon } from '@kasuwa/ui';
import { openSidePanel } from '@/shell/registry/side-panels';
import { AskAiButton } from './ask-ai-button';

/** Header buttons for a record page (S4 mounts these): "Summarise" and "Ask AI". */
export function AiRecordActions({ object, id, label }: { object: string; id: string; label?: string }) {
  const t = useTranslations('ai');
  return (
    <>
      <Button size="sm" variant="secondary" leftIcon={<SparklesIcon size={14} />} onClick={() => openSidePanel('ai.summary', { object, id })}>
        {t('summarise')}
      </Button>
      <AskAiButton record={{ object, id, label }} />
    </>
  );
}
