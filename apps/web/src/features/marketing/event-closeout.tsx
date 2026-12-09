'use client';

import { useTranslations } from 'next-intl';
import { DropdownMenu, MoreIcon, Skeleton } from '@kasuwa/ui';
import { useAccess } from '@/features/actions/access';
import { Meter, SideCard, relBtn } from '@/features/relay/relay-ui';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { useCancelRegistration, useCloseOutEvent, useEventCloseout } from './use-event-closeout';

/** "Close out event" in the page header: marks everyone who never checked in as a no-show and completes the event. */
export function CloseOutEventButton({ eventId, status }: { eventId: string; status: string }) {
  const t = useTranslations('w24cMarketing.closeOut');
  const confirm = useConfirm();
  const access = useAccess();
  const q = useEventCloseout(eventId);
  const stats = q.data?.stats;
  const waiting = stats ? Math.max(0, stats.registered - stats.attended - stats.noShow) : 0;
  const close = useCloseOutEvent(eventId, waiting);
  const done = status === 'completed' || status === 'cancelled' || !!q.data?.closedOut;
  if (done) return null;
  const allowed = access.has('MARKETING_MANAGE');
  const onClick = async () => {
    const ok = await confirm({ title: t('title'), description: t('body', { n: waiting }), confirmLabel: t('confirm') });
    if (ok) close.mutate(undefined, { onSuccess: (r) => notify.success(t('done', { n: r.noShows })) });
  };
  return <button type="button" className={relBtn} disabled={!allowed || !stats || close.isPending} title={allowed ? undefined : t('noAccess')} onClick={() => void onClick()}>{t('button')}</button>;
}

/** The "..." on an attendee row: cancel a registration that has not been checked in. */
export function CancelRegistrationMenu({ eventId, registrationId, name }: { eventId: string; registrationId: string; name: string }) {
  const t = useTranslations('w24cMarketing.closeOut');
  const confirm = useConfirm();
  const access = useAccess();
  const cancel = useCancelRegistration(eventId);
  if (!access.has('MARKETING_MANAGE')) return null;
  const onCancel = async () => {
    if (await confirm({ title: t('cancelTitle', { name }), description: t('cancelBody'), confirmLabel: t('cancelConfirm'), cancelLabel: t('keep'), danger: true })) cancel.mutate(registrationId);
  };
  return (
    <DropdownMenu
      trigger={<button type="button" aria-label={t('rowActions', { name })} title={t('rowActions', { name })} className="flex size-7 flex-none items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={16} aria-hidden /></button>}
      items={[{ label: t('cancelRegistration'), onSelect: () => void onCancel() }]}
    />
  );
}

/** Door numbers of the event: who came, who did not, who cancelled. */
export function AttendanceCard({ eventId }: { eventId: string }) {
  const t = useTranslations('w24cMarketing.attendance');
  const f = useFormat();
  const q = useEventCloseout(eventId);
  return (
    <SideCard title={t('title')} action={q.data && q.data.stats.registered > 0 ? <span className="text-[13px] text-slate tabular-nums">{t('rate', { pct: q.data.stats.attendanceRate })}</span> : undefined}>
      {q.isPending ? <Skeleton className="h-20" /> : q.isError ? <p role="alert" className="m-0 text-[14px] text-status-critical-text">{t('error')}</p> : q.data.stats.registered === 0 && q.data.stats.cancelled === 0 ? (
        <p className="m-0 text-[14px] text-slate">{t('empty')}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {(['attended', 'noShow', 'cancelled'] as const).map((k) => {
            const s = q.data.stats;
            const base = Math.max(1, s.registered + s.cancelled);
            return (
              <div key={k} className="flex flex-col gap-1">
                <span className="flex justify-between gap-3 text-[13px]"><span className="text-slate-strong">{t(`row.${k}`)}</span><span className="font-semibold tabular-nums">{f.number(s[k])}</span></span>
                <Meter pct={(s[k] / base) * 100} tone={k === 'attended' ? 'bg-jade' : k === 'noShow' ? 'bg-champagne' : 'bg-div-5'} />
              </div>
            );
          })}
        </div>
      )}
    </SideCard>
  );
}
