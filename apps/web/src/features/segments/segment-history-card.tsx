'use client';

import { useTranslations } from 'next-intl';
import { Skeleton, initials } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { Pill, SideCard } from '@/features/relay/relay-ui';
import { useSegmentHistory } from './use-segment-history';

const SHOWN = 6;

/** Who joined or left the segment and why, newest first. Sits under "who is in it now" on a saved segment. */
export function SegmentHistoryCard({ segmentId }: { segmentId: string }) {
  const t = useTranslations('w24cSegments.history');
  const f = useFormat();
  const q = useSegmentHistory(segmentId);
  const rows = q.data ?? [];
  return (
    <SideCard title={t('title')} action={rows.length ? <span className="text-[13px] text-slate">{t('count', { count: rows.length })}</span> : undefined}>
      {q.isPending ? <Skeleton className="h-24" /> : q.isError ? (
        <p role="alert" className="m-0 text-[14px] text-status-critical-text">{t('error')}</p>
      ) : rows.length === 0 ? (
        <p className="m-0 text-[14px] text-slate">{t('empty')}</p>
      ) : (
        <div className="flex flex-col">
          {rows.slice(0, SHOWN).map((e) => {
            const name = e.name ?? t('unknownPerson');
            return (
              <div key={`${e.recordId}${e.occurredAt}`} className="flex min-h-11 items-center gap-3 border-t border-divider">
                <span aria-hidden className="flex size-7 flex-none items-center justify-center rounded-full bg-divider text-[12px] font-semibold text-slate-strong">{initials(name)}</span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[14px] font-medium">{name}</span>
                  <span className="truncate text-[12px] text-slate">{[(t.has(`reason.${e.reason ?? 'rules'}`) ? t(`reason.${e.reason ?? 'rules'}`) : e.reason), f.relative(e.occurredAt)].join(' · ')}</span>
                </span>
                <Pill tone={e.kind === 'join' ? 'jade' : 'neutral'}>{t(e.kind)}</Pill>
              </div>
            );
          })}
        </div>
      )}
      <span className="text-[12px] text-slate">{t('note')}</span>
    </SideCard>
  );
}
