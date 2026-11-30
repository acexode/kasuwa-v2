'use client';

import { ChevronDownIcon, ChevronUpIcon } from '@kasuwa/ui';
import { rpIconBtn } from './rp-ui';
import { useTranslations } from 'next-intl';
import { useShortcut } from '@/shell/shortcuts';
import { useRecordNeighbours } from './record-nav';

/** Up / down arrows, "3 of 120 in Lagos customers" (only when the record was opened from a view) and the j / k / alt+arrow shortcuts. `go` receives the id to step to. */
export function RecordNavControls({ object, id, go }: { object: string; id: string; go: (id: string) => void }) {
  const t = useTranslations('recordPage.record');
  const tc = useTranslations('contact360');
  const nb = useRecordNeighbours(object, id);
  const prev = () => nb.prev && go(nb.prev);
  const next = () => nb.next && go(nb.next);
  const on = nb.index >= 0;
  useShortcut('k', prev, { description: t('previous'), scope: 'global', enabled: on });
  useShortcut('j', next, { description: t('next'), scope: 'global', enabled: on });
  useShortcut('alt+up', prev, { description: t('previous'), scope: 'global', enabled: on });
  useShortcut('alt+down', next, { description: t('next'), scope: 'global', enabled: on });
  if (!on) return null;
  const btn = rpIconBtn;
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-slate" role="group" aria-label={t('position', { index: nb.index + 1, total: nb.total })}>
      {nb.view && <span className="tabular-nums max-md:hidden" data-testid="record-position">{tc('nav.inView', { index: nb.index + 1, total: nb.total, view: nb.view.name })}</span>}
      <span className="inline-flex gap-0">
        <button type="button" className={btn} aria-label={t('previous')} title={`${t('previous')} · K`} disabled={!nb.prev} onClick={prev}><ChevronUpIcon size={18} strokeWidth={1.9} aria-hidden /></button>
        <button type="button" className={btn} aria-label={t('next')} title={`${t('next')} · J`} disabled={!nb.next} onClick={next}><ChevronDownIcon size={18} strokeWidth={1.9} aria-hidden /></button>
      </span>
    </span>
  );
}
