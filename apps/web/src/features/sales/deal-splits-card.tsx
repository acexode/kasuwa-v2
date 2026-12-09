'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, CloseIcon, Input, PlusIcon, Select, Skeleton } from '@kasuwa/ui';
import { useAccess } from '@/features/actions/access';
import { useMembers } from '@/features/activities/api';
import { Pill } from '@/features/relay/relay-ui';
import { notify } from '@/shell/notify';
import { totalOf, type SplitInput } from './deal-splits.fixtures';
import { useDealSplits, useSaveSplits } from './use-deal-splits';

/** Who shares the credit for a deal. The shares must add up to 100% before they can be saved. */
export function DealSplitsCard({ opportunityId }: { opportunityId: string }) {
  const t = useTranslations('w24cSales.splits');
  const { can } = useAccess();
  const members = useMembers();
  const seed = (members.data ?? []).slice(0, 2).map((m) => m.id);
  const q = useDealSplits(opportunityId, seed);
  const save = useSaveSplits(opportunityId, seed);
  const [rows, setRows] = useState<SplitInput[]>([]);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (q.data && !dirty) setRows(q.data.splits.map(({ memberId, percent, splitType }) => ({ memberId, percent, splitType }))); }, [q.data, dirty]);
  const editable = can('opportunity', 'update');
  const total = totalOf(rows);
  const ok = rows.length > 0 && total === 100 && rows.every((r) => r.memberId && r.percent > 0);
  const edit = (next: SplitInput[]) => { setRows(next); setDirty(true); };
  const options = (members.data ?? []).map((m) => ({ value: m.id, label: m.name }));
  const used = new Set(rows.map((r) => r.memberId));
  const free = options.find((o) => !used.has(o.value));
  return (
    <section aria-label={t('title')} className="flex flex-col gap-2" data-testid="deal-splits">
      <div className="flex items-center gap-2">
        <h3 className="m-0 flex-1 text-[14px] font-semibold">{t('title')}</h3>
        {rows.length > 0 && <Pill tone={total === 100 ? 'jade' : 'champagne'}>{t('total', { pct: total })}</Pill>}
      </div>
      {q.isPending || members.isPending ? <Skeleton className="h-16" /> : (
        <>
          {rows.length === 0 && <p className="m-0 text-[13px] text-slate">{t('empty')}</p>}
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <div className="min-w-0 flex-1"><Select aria-label={t('member')} disabled={!editable} value={r.memberId} onValueChange={(v) => edit(rows.map((x, j) => (j === i ? { ...x, memberId: v } : x)))} options={options} /></div>
              <div className="w-[72px] flex-none"><Input aria-label={t('percent')} inputMode="decimal" disabled={!editable} value={String(r.percent)} onChange={(e) => edit(rows.map((x, j) => (j === i ? { ...x, percent: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 } : x)))} /></div>
              {editable && <button type="button" aria-label={t('remove')} title={t('remove')} onClick={() => edit(rows.filter((_, j) => j !== i))} className="flex size-8 flex-none items-center justify-center rounded-lg border-0 bg-transparent text-slate hover:bg-seg-track"><CloseIcon size={14} aria-hidden /></button>}
            </div>
          ))}
          {editable && (
            <div className="flex items-center gap-2">
              <button type="button" disabled={!free} onClick={() => free && edit([...rows, { memberId: free.value, percent: 0, splitType: 'REVENUE' }])} className="inline-flex w-fit items-center gap-1 border-0 bg-transparent p-0 text-[13px] font-medium text-jade-link disabled:opacity-50"><PlusIcon size={14} aria-hidden />{t('add')}</button>
              <span className="flex-1" />
              {dirty && <Button size="sm" variant="primary" disabled={!ok || save.isPending} onClick={() => save.mutate(rows, { onSuccess: () => { setDirty(false); notify.success(t('saved')); } })}>{t('save')}</Button>}
            </div>
          )}
          {dirty && !ok && rows.length > 0 && <p role="status" className="m-0 text-[12px] text-champagne-text">{t('mustTotal')}</p>}
        </>
      )}
    </section>
  );
}
