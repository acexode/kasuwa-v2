'use client';

import { ChevronDown, ChevronUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { IconButton } from '@kasuwa/ui';
import { useShortcut } from '@/shell/shortcuts';
import { useRecordNeighbours } from './record-nav';

/** Up / down arrows, "3 of 120" and the j / k / alt+arrow shortcuts. `go` receives the id to step to. */
export function RecordNavControls({ object, id, go }: { object: string; id: string; go: (id: string) => void }) {
  const t = useTranslations('recordPage.record');
  const nb = useRecordNeighbours(object, id);
  const prev = () => nb.prev && go(nb.prev);
  const next = () => nb.next && go(nb.next);
  const on = nb.index >= 0;
  useShortcut('k', prev, { description: t('previous'), scope: 'global', enabled: on });
  useShortcut('j', next, { description: t('next'), scope: 'global', enabled: on });
  useShortcut('alt+up', prev, { description: t('previous'), scope: 'global', enabled: on });
  useShortcut('alt+down', next, { description: t('next'), scope: 'global', enabled: on });
  if (!on) return null;
  return (
    <span className="flex items-center gap-1" role="group" aria-label={t('position', { index: nb.index + 1, total: nb.total })}>
      <IconButton size="sm" variant="ghost" label={t('previous')} icon={<ChevronUp size={14} />} disabled={!nb.prev} onClick={prev} />
      <IconButton size="sm" variant="ghost" label={t('next')} icon={<ChevronDown size={14} />} disabled={!nb.next} onClick={next} />
      <span className="text-xs text-fg-muted" data-testid="record-position">{t('positionShort', { index: nb.index + 1, total: nb.total })}</span>
    </span>
  );
}
