'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { DatePicker, Sheet, Skeleton, TrashIcon } from '@kasuwa/ui';
import { btnPrimary32 } from '@/features/channels/ch-ui';
import { Disc } from '@/features/callcentre/cc-ui';
import { Pill, relRowBtn, SideCard } from '@/features/relay/relay-ui';
import { shortDay } from '@/features/relay/detail-ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { Labelled, LabelledSelect, YouInput } from '@/features/settings/you-ui';
import { notify } from '@/shell/notify';
import { METRICS, useContests, useCreateTarget, useMembers, useRemoveTarget, useStandings, useStartContest, useTargets, type Contest, type Metric } from './use-gamification-admin';

const TEAM = '_team';
const money = new Set<Metric>(['won_amount', 'pipeline_created']);
const useAdmin = () => useMyProfile().data?.permissionFlags.includes('REVENUE_ADMIN') ?? false;
const value = (m: Metric, v: number, locale: string) => (money.has(m) ? `₦${new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(v)}` : new Intl.NumberFormat(locale).format(v));

function TargetSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations('w24d.gamification');
  const members = useMembers();
  const create = useCreateTarget();
  const [member, setMember] = useState(TEAM);
  const [metric, setMetric] = useState<Metric>('won_amount');
  const [amount, setAmount] = useState('');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const ok = Number(amount) > 0 && from && to && to >= from;
  const save = () => create.mutate({ memberId: member === TEAM ? null : member, metric, targetValue: Number(amount), startsOn: from!, endsOn: to! }, {
    onSuccess: () => { notify.success(t('targetSaved')); setAmount(''); setFrom(null); setTo(null); onClose(); }, onError: (e) => notify.error(e, t('failed')),
  });
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title={t('newTarget')} subtitle={t('targetLead')} closeLabel={t('close')} className="!max-w-[440px]"
      footer={<><button type="button" className={relRowBtn} onClick={onClose}>{t('cancel')}</button><button type="button" className={`${btnPrimary32} !h-9`} disabled={!ok || create.isPending} onClick={save}>{t('save')}</button></>}>
      <div className="flex flex-col gap-5 p-6">
        <LabelledSelect label={t('who')} value={member} onValueChange={setMember} options={[{ value: TEAM, label: t('wholeTeam') }, ...(members.data ?? []).map((m) => ({ value: m.id, label: m.name }))]} />
        <LabelledSelect label={t('metric')} value={metric} onValueChange={(v) => setMetric(v as Metric)} options={METRICS.map((m) => ({ value: m, label: t(`metrics.${m}`) }))} />
        <Labelled label={t('amount')} hint={money.has(metric) ? t('amountMoney') : undefined}>{(id) => <YouInput id={id} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />}</Labelled>
        <div className="grid grid-cols-2 gap-4">
          <Labelled label={t('starts')}>{(id) => <DatePicker id={id} value={from} onValueChange={setFrom} />}</Labelled>
          <Labelled label={t('ends')} error={from && to && to < from ? t('endsBefore') : undefined}>{(id) => <DatePicker id={id} value={to} onValueChange={setTo} />}</Labelled>
        </div>
      </div>
    </Sheet>
  );
}

/** Targets the leaderboard measures people against: set one for the whole team or one seller, and remove it. */
export function TargetsAdminCard() {
  const t = useTranslations('w24d.gamification');
  const locale = useLocale();
  const admin = useAdmin();
  const targets = useTargets();
  const members = useMembers();
  const remove = useRemoveTarget();
  const [adding, setAdding] = useState(false);
  const who = (id: string | null) => (id ? members.data?.find((m) => m.id === id)?.name ?? id : t('wholeTeam'));
  return (
    <SideCard title={t('targetsTitle')} action={admin ? <button type="button" className={relRowBtn} onClick={() => setAdding(true)}>{t('newTarget')}</button> : undefined}>
      {targets.isLoading ? <Skeleton className="h-20 w-full" /> : null}
      {targets.error ? <p role="alert" className="m-0 text-[13px] text-status-critical-text">{t('loadError')}</p> : null}
      {targets.data && !targets.data.length ? <p className="m-0 text-[13px] text-slate">{t('noTargets')}</p> : null}
      {(targets.data ?? []).map((x) => (
        <div key={x.id} className="flex items-center gap-3 border-t border-divider pt-3">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[14px] font-semibold">{t(`metrics.${x.metric}`)} · {value(x.metric, x.targetValue, locale)}</span>
            <span className="truncate text-[12px] text-slate">{who(x.memberId)} · {shortDay(x.startsOn, locale)} – {shortDay(x.endsOn, locale)}</span>
          </span>
          {admin ? <button type="button" aria-label={t('removeTarget')} title={t('removeTarget')} className="flex size-8 items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong hover:bg-surface-sunken" onClick={() => remove.mutate(x.id, { onSuccess: () => notify.success(t('targetRemoved')) })}><TrashIcon size={16} /></button> : null}
        </div>
      ))}
      {!admin ? <p className="m-0 text-[12px] text-slate">{t('adminOnly')}</p> : null}
      <TargetSheet open={adding} onClose={() => setAdding(false)} />
    </SideCard>
  );
}

function Standings({ contest }: { contest: Contest }) {
  const t = useTranslations('w24d.gamification');
  const locale = useLocale();
  const rows = useStandings(contest.id);
  if (rows.isLoading) return <Skeleton className="h-16 w-full" />;
  if (!rows.data?.length) return <p className="m-0 text-[13px] text-slate">{t('noStandings')}</p>;
  return (
    <ol className="m-0 flex list-none flex-col p-0" aria-label={t('standings', { name: contest.name })}>
      {rows.data.map((r) => (
        <li key={r.memberId} className="flex min-h-10 items-center gap-3 border-t border-divider">
          <span className="w-5 text-[14px] font-semibold tabular-nums">{r.rank}</span><Disc name={r.name} />
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{r.name}</span>
          <span className="text-[14px] font-semibold tabular-nums">{value(contest.metric, r.value, locale)}</span>
        </li>
      ))}
    </ol>
  );
}

/** Sales contests: start a draft, then watch the standings while it runs (a finished contest keeps its final result). */
export function ContestsCard() {
  const t = useTranslations('w24d.gamification');
  const locale = useLocale();
  const admin = useAdmin();
  const contests = useContests();
  const start = useStartContest();
  const [open, setOpen] = useState<string | null>(null);
  const first = contests.data?.find((c) => c.status === 'ACTIVE') ?? contests.data?.[0];
  const shown = contests.data?.find((c) => c.id === (open ?? first?.id));
  return (
    <SideCard title={t('contestsTitle')}>
      {contests.isLoading ? <Skeleton className="h-20 w-full" /> : null}
      {contests.error ? <p role="alert" className="m-0 text-[13px] text-status-critical-text">{t('loadError')}</p> : null}
      {contests.data && !contests.data.length ? <p className="m-0 text-[13px] text-slate">{t('noContests')}</p> : null}
      {(contests.data ?? []).map((c) => (
        <div key={c.id} className="flex items-center gap-3 border-t border-divider pt-3">
          <button type="button" aria-pressed={shown?.id === c.id} className="flex min-w-0 flex-1 flex-col border-0 bg-transparent p-0 text-left" onClick={() => setOpen(c.id)}>
            <span className="truncate text-[14px] font-semibold">{c.name}</span>
            <span className="truncate text-[12px] text-slate">{t(`metrics.${c.metric}`)}{c.endsAt ? ` · ${t('endsOn', { date: shortDay(c.endsAt, locale) })}` : ''}</span>
          </button>
          <Pill tone={c.status === 'ACTIVE' ? 'jade' : c.status === 'DRAFT' ? 'neutral' : 'champagne'}>{t(`status.${c.status}`)}</Pill>
          {c.status === 'DRAFT' ? <button type="button" className={relRowBtn} disabled={!admin || start.isPending} onClick={() => start.mutate(c.id, { onSuccess: () => notify.success(t('started', { name: c.name })), onError: (e) => notify.error(e, t('failed')) })}>{t('start')}</button> : null}
        </div>
      ))}
      {shown && shown.status !== 'DRAFT' ? <Standings key={shown.id} contest={shown} /> : null}
    </SideCard>
  );
}
