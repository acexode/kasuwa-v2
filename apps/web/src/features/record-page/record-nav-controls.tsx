'use client';

import { ChevronDownIcon, ChevronUpIcon } from '@kasuwa/ui';
import { useTranslations } from 'next-intl';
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
  const btn = 'grid size-[26px] place-items-center rounded-[7px] border border-ring-control bg-surface text-slate-strong hover:bg-seg-track disabled:opacity-40';
  return (
    <span className="inline-flex items-center gap-2 text-[12.5px] text-slate" role="group" aria-label={t('position', { index: nb.index + 1, total: nb.total })}>
      <span className="tabular-nums" data-testid="record-position">{t('positionShort', { index: nb.index + 1, total: nb.total })}</span>
      <span className="inline-flex gap-0.5">
        <button type="button" className={btn} aria-label={t('previous')} title={`${t('previous')} · K`} disabled={!nb.prev} onClick={prev}><ChevronUpIcon size={13} aria-hidden /></button>
        <button type="button" className={btn} aria-label={t('next')} title={`${t('next')} · J`} disabled={!nb.next} onClick={next}><ChevronDownIcon size={13} aria-hidden /></button>
      </span>
    </span>
  );
}
