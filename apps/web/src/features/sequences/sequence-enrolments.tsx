'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Skeleton } from '@kasuwa/ui';
import { useAccess } from '@/features/actions/access';
import { BodyRow, FilterChip, HeadRow, Initials, Meter, Pill, StatCards, Surface, relRowBtn, type PillTone } from '@/features/relay/relay-ui';
import { useFormat } from '@/lib/preferences';
import { useConfirm } from '@/shell/confirm';
import { useSequenceEnrolments, useStopEnrolment, type SequenceEnrolment } from './use-sequence-enrolments';

const COLS = 'minmax(0,1.6fr) 120px 110px 130px 120px 80px';
const TONE: Record<string, PillTone> = { active: 'champagne', replied: 'jade', completed: 'neutral', stopped: 'neutral' };

/** "Enrolments" tab of a sequence: everyone in it, where they are, and a Stop button for those still active. */
export function SequenceEnrolments({ sequenceId, stepCount }: { sequenceId: string; stepCount: number }) {
  const t = useTranslations('w24cSequences.enrolments');
  const f = useFormat();
  const confirm = useConfirm();
  const access = useAccess();
  const q = useSequenceEnrolments(sequenceId);
  const stop = useStopEnrolment(sequenceId);
  const [status, setStatus] = useState('');
  const canStop = access.can('sequence', 'update');
  const rows = (q.data?.enrolments ?? []).filter((e) => !status || e.status === status);

  const onStop = async (e: SequenceEnrolment) => {
    const ok = await confirm({ title: t('stopTitle', { name: e.personName }), description: t('stopBody'), confirmLabel: t('stop'), danger: true });
    if (ok) stop.mutate(e.id);
  };
  const reason = (e: SequenceEnrolment) => (e.status === 'stopped' && e.stopReason ? (t.has(`reason.${e.stopReason}`) ? t(`reason.${e.stopReason}`) : e.stopReason) : null);

  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="sequence-enrolments">
      <div className="flex flex-wrap items-center gap-2">
        <FilterChip label={t('status')} value={status} onChange={setStatus} anyLabel={t('anyStatus')} options={['active', 'replied', 'completed', 'stopped'].map((s) => ({ value: s, label: t(`state.${s}`) }))} />
      </div>
      <Surface className="overflow-x-auto">
        <div style={{ minWidth: 720 }}>
          <HeadRow cols={COLS}><span>{t('person')}</span><span>{t('statusCol')}</span><span>{t('step')}</span><span>{t('nextDue')}</span><span>{t('enrolled')}</span><span /></HeadRow>
          {q.isPending ? <div className="p-4"><Skeleton className="h-16" /></div> : q.isError ? (
            <p role="alert" className="m-0 px-4 py-8 text-center text-md text-status-critical-text">{t('error')}</p>
          ) : rows.length === 0 ? (
            <p className="m-0 px-4 py-8 text-center text-md text-slate">{status ? t('noneMatch') : t('empty')}</p>
          ) : rows.map((e) => (
            <BodyRow key={e.id} cols={COLS} min={56}>
              <span className="flex min-w-0 items-center gap-2.5"><Initials name={e.personName} /><span className="flex min-w-0 flex-col"><span className="truncate text-[14px] font-medium">{e.personName}</span>{e.company && <span className="truncate text-[12px] text-slate">{e.company}</span>}</span></span>
              <span className="flex flex-col gap-0.5"><Pill tone={TONE[e.status] ?? 'neutral'}>{t(`state.${e.status}`)}</Pill>{reason(e) && <span className="text-[12px] text-slate">{reason(e)}</span>}</span>
              <span className="text-[13px] text-slate-strong tabular-nums">{t('stepOf', { n: Math.min(e.stepIndex + 1, stepCount), total: stepCount })}</span>
              <span className="text-[13px] text-slate-strong tabular-nums">{e.nextDueAt ? f.date(e.nextDueAt) : '—'}</span>
              <span className="text-[13px] text-slate-strong tabular-nums">{f.date(e.enrolledAt)}</span>
              <span className="flex justify-end">{e.status === 'active' && <button type="button" className={relRowBtn} disabled={!canStop || stop.isPending} title={canStop ? undefined : t('noAccess')} onClick={() => void onStop(e)}>{t('stop')}</button>}</span>
            </BodyRow>
          ))}
        </div>
      </Surface>
    </div>
  );
}

/** "Stats" tab: where everyone who was ever enrolled ended up. */
export function SequenceStatsTab({ sequenceId }: { sequenceId: string }) {
  const t = useTranslations('w24cSequences.stats');
  const f = useFormat();
  const q = useSequenceEnrolments(sequenceId);
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError) return <p role="alert" className="m-0 text-[14px] text-status-critical-text">{t('error')}</p>;
  const s = q.data.stats;
  if (s.enrolled === 0) return <Surface className="p-6"><p className="m-0 text-md text-slate">{t('empty')}</p></Surface>;
  const pct = (n: number) => Math.round((n / s.enrolled) * 100);
  const rows = [
    { key: 'active', n: s.active, tone: 'bg-div-5' },
    { key: 'replied', n: s.replied, tone: 'bg-jade' },
    { key: 'completed', n: s.completed, tone: 'bg-div-5' },
    { key: 'stopped', n: s.stopped, tone: 'bg-champagne' },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="sequence-stats">
      <StatCards items={[
        { key: 'enrolled', label: t('enrolled'), value: f.number(s.enrolled), sub: t('enrolledSub') },
        { key: 'active', label: t('active'), value: f.number(s.active), sub: t('activeSub', { pct: pct(s.active) }) },
        { key: 'replied', label: t('replied'), value: f.number(s.replied), sub: t('repliedSub', { pct: pct(s.replied) }) },
      ]} />
      <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
        <h2 className="m-0 text-lg font-semibold">{t('outcomes')}</h2>
        {rows.map((r) => (
          <div key={r.key} className="flex flex-col gap-1">
            <span className="flex justify-between gap-3 text-[13px]"><span className="text-slate-strong">{t(`outcome.${r.key}`)}</span><span className="font-semibold tabular-nums">{f.number(r.n)}<span className="font-normal text-slate"> · {pct(r.n)}%</span></span></span>
            <Meter pct={pct(r.n)} tone={r.tone} height={6} />
          </div>
        ))}
      </section>
    </div>
  );
}
