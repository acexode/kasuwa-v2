'use client';

import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { Button, Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { openSidePanel } from '@/shell/registry/side-panels';
import { LoadError } from '@/shell/load-error';

export type SummaryPanelProps = { object: string; id: string };

/** Side-panel page `ai.summary`: one-shot record summary in the user's language. */
export default function SummaryPanel({ object, id }: SummaryPanelProps) {
  const t = useTranslations('ai');
  const m = useMutation({ mutationFn: async () => (await api.post<ItemResponse<{ summary: string }>>('/ai/summarise', { object, id })).data });
  useEffect(() => {
    m.mutate();
  }, [object, id]);
  return (
    <div className="flex flex-col gap-3 p-4">
      <h2 className="text-md font-semibold">{t('summaryTitle')}</h2>
      {m.isPending ? <div aria-busy className="flex flex-col gap-2"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-4/6" /></div> : null}
      {m.error ? <LoadError error={m.error} onRetry={() => m.mutate()} /> : null}
      {m.data ? <div className="whitespace-pre-wrap text-base">{m.data.summary}</div> : null}
      <Button variant="secondary" onClick={() => openSidePanel('ai.chat', { record: { object, id } })}>{t('askRecordCommand')}</Button>
    </div>
  );
}
