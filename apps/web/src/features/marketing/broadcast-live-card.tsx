'use client';

import { useTranslations } from 'next-intl';
import { Skeleton } from '@kasuwa/ui';
import { useAccess } from '@/features/actions/access';
import { eyebrow } from '@/features/relay/detail-ui';
import { Meter, relBtn } from '@/features/relay/relay-ui';
import { useFormat } from '@/lib/preferences';
import { useConfirm } from '@/shell/confirm';
import { useBroadcastLive, useCancelBroadcast } from './use-broadcast-live';

const side = 'flex min-w-0 flex-col gap-2 rounded-card bg-surface px-[18px] py-4 shadow-[0_0_0_1px_var(--k-ring)]';

/** Live queue of a broadcast that has not finished: how many messages are waiting, plus Cancel. Hidden once the broadcast is done. */
export function BroadcastLiveCard({ id, status, name }: { id: string; status: string; name: string }) {
  const t = useTranslations('w24cMarketing.broadcastLive');
  const f = useFormat();
  const confirm = useConfirm();
  const access = useAccess();
  const q = useBroadcastLive(id);
  const cancel = useCancelBroadcast(id);
  const open = status === 'scheduled' || status === 'sending';
  if (!open) return null;
  if (q.isPending) return <section className={side}><Skeleton className="h-24" /></section>;
  if (q.isError) return <section className={side}><p role="alert" className="m-0 text-[14px] text-status-critical-text">{t('error')}</p></section>;
  const s = q.data.stats;
  const cancelled = q.data.cancelled;
  const canSend = access.has('MARKETING_SEND');
  const rows = [
    { key: 'sent', n: s.sent, tone: 'bg-jade' },
    { key: 'queued', n: s.queued, tone: 'bg-div-5' },
    { key: 'failed', n: s.failed, tone: 'bg-status-critical' },
    { key: 'skipped', n: s.skipped, tone: 'bg-champagne' },
  ];
  const onCancel = async () => {
    const ok = await confirm({ title: t('cancelTitle', { name }), description: t('cancelBody', { n: f.number(s.queued) }), confirmLabel: t('cancel'), cancelLabel: t('keep'), danger: true });
    if (ok) cancel.mutate();
  };
  return (
    <section className={side} data-testid="broadcast-live">
      <span className={eyebrow + ' !font-semibold'}>{t(cancelled ? 'titleCancelled' : 'title').toUpperCase()}</span>
      {s.recipients === 0 ? <p className="m-0 text-[14px] text-slate">{t('empty')}</p> : rows.map((r) => (
        <div key={r.key} className="flex flex-col gap-1">
          <span className="flex justify-between gap-3 text-[13px]"><span className="text-slate-strong">{t(`row.${r.key}`)}</span><span className="font-semibold tabular-nums">{f.number(r.n)}</span></span>
          <Meter pct={(r.n / s.recipients) * 100} tone={r.tone} />
        </div>
      ))}
      {!cancelled && s.recipients > 0 && (
        <>
          <button type="button" className={relBtn} disabled={!canSend || cancel.isPending} title={canSend ? undefined : t('noAccess')} onClick={() => void onCancel()}>{t('cancel')}</button>
          <p className="m-0 text-[12px] text-slate">{t('note')}</p>
        </>
      )}
      {cancelled && <p className="m-0 text-[14px] text-slate-strong">{t('cancelled', { n: f.number(s.skipped) })}</p>}
    </section>
  );
}
