'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DownloadIcon, EmptyState, FilterIcon, PlayIcon, PauseIcon, QaIcon, Skeleton, WarningIcon, CheckIcon, cn } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { notify } from '@/shell/notify';
import { Disc, clock, firstName } from '@/features/callcentre/cc-ui';
import { CallCentreNav } from '@/features/relay/call-centre-nav';
import { Pill, RelayHeader, RelayPage, Seg, relBtn, type PillTone } from '@/features/relay/relay-ui';
import { patch, post, useAct, useGet } from '@/features/telephony/hooks';
import { BARS, useReviewAudio, type Channel } from './review-audio';
import type { Answers, AnswerValue, Question, Section } from './scoring';

export type FlagKind = 'notice_not_played' | 'id_check_skipped' | 'low_csat' | 'long_silence' | 'supervisor_request' | 'review_requested' | 'random_sample' | 'sampled';
/** What the transcript check found: the line the script asked for and the closest line the agent said. */
export type FlagEvidence = { note?: string; expected?: string; closest?: { text: string; atMs: number | null } | null; score?: number };
export type Flag = { kind: FlagKind; severity: 'critical' | 'warning' | 'info'; atMs: number | null; value: number | null; evidence?: FlagEvidence | null };
type QueueItem = { evaluationId: string | null; callId: string; ref: string; status: string; score: number | null; agentName: string | null; queue: string | null; startedAt: string | null; durationSeconds: number | null; flags: Flag[] };
type Queue = { counts: { toReview: number; reviewed: number; all: number }; scorecard: string | null; items: QueueItem[] };
type Review = {
  id: string; callId: string; status: string; agentId: string | null; answers: Answers; notes: Record<string, string>; evaluatorId: string | null;
  scorecard: { id: string; name: string; passMark: number; sections: Section[] };
  call: { id: string; ref: string; queue: string | null; direction: string; startedAt: string | null; durationSeconds: number | null; hasRecording: boolean; mos: number | null; jitterMs: number | null; packetLossPct: number | null; agentName: string | null; contactName: string | null };
  flags: Flag[]; coaching: { id: string; atMs: number; body: string; shared: boolean; author: string | null }[]; complianceRisk: { id: string } | null;
};
type Line = { speaker: 'agent' | 'customer'; text: string; atMs?: number };
type Tab = 'to_review' | 'reviewed' | 'all';

const FLAG_TONE: Record<Flag['severity'], string> = { critical: 'bg-status-critical-tint text-status-critical-text', warning: 'bg-champagne-tint text-champagne-text', info: 'bg-divider text-slate-strong' };
const MARK: Record<Flag['severity'], string> = { critical: 'bg-status-critical', warning: 'bg-champagne', info: 'bg-slate' };
const STATUS_TONE: Record<string, PillTone> = { NOT_SCORED: 'neutral', DRAFT: 'champagne', SUBMITTED: 'jade', DISPUTED: 'critical', RESOLVED: 'neutral' };
const SPEEDS = [1, 1.5, 2] as const;
const TZ = 'Africa/Lagos';

/** Queue rows are keyed by their evaluation; a flagged call nobody has scored yet is keyed by the call. */
const keyOf = (i: Pick<QueueItem, 'evaluationId' | 'callId'>) => i.evaluationId ?? `call:${i.callId}`;
const mmss = (ms: number) => clock(Math.floor(ms / 1000));
const answerKey = (q: Question, v: AnswerValue | undefined) => (v === undefined ? '' : v === null ? 'na' : q.type === 'yesno' ? (v ? 'yes' : 'no') : String(v));

/** Pure: the average of the answered, applicable criteria on a five-point scale (weights count), or null when none are scored yet. */
export function scoreOutOfFive(sections: Section[], answers: Answers): number | null {
  let num = 0;
  let den = 0;
  for (const q of sections.flatMap((s) => s.questions)) {
    const v = answers[q.id];
    if (v === undefined || v === null) continue;
    num += (q.type === 'yesno' ? (v === true ? 1 : 0) : (v as number) / q.max) * q.weight;
    den += q.weight;
  }
  return den === 0 ? null : (num / den) * 5;
}

/** Pure: which transcript line a time falls on (the last line that began at or before it). */
export function lineAt(lines: Line[], atMs: number): number {
  let hit = -1;
  lines.forEach((l, i) => { if (typeof l.atMs === 'number' && l.atMs <= atMs) hit = i; });
  return hit;
}

function flagText(f: Flag, t: (k: string, v?: Record<string, string | number>) => string): string {
  if (f.kind === 'long_silence') return t('flag.long_silence', { time: clock(f.value ?? 0) });
  if (f.kind === 'low_csat') return t('flag.low_csat', { n: f.value ?? 0 });
  return t(`flag.${f.kind}`);
}

export function QaReviewPage() {
  const t = useTranslations('callCentre.qa');
  const locale = useLocale();
  const tenant = getTenant();
  const initial = useSearchParams().get('e');
  const [tab, setTab] = useState<Tab>('to_review');
  const [search, setSearch] = useState('');
  const [sel, setSel] = useState<string | null>(initial);
  const started = useRef<string | null>(null);
  const queue = useGet<Queue>(`/qa/review-queue?tab=${tab}${search ? `&q=${encodeURIComponent(search)}` : ''}`);
  const items = useMemo(() => queue.data?.items ?? [], [queue.data]);
  useEffect(() => {
    // Never select a call nobody has scored: opening it starts an evaluation.
    const first = items.find((i) => i.evaluationId);
    if (!first || (started.current !== null && sel === started.current)) return;
    if (!sel || !items.some((i) => i.evaluationId === sel)) setSel(first.evaluationId);
  }, [items, sel]);
  const start = useAct((callId: string) => post<{ evaluationId: string }>(`/qa/calls/${callId}/start-review`), { onDone: (r) => { started.current = r.evaluationId; setSel(r.evaluationId); } });
  const review = useGet<Review>(sel ? `/qa/evaluations/${sel}/review` : null);
  const fmt = locale === 'en' ? 'en-GB' : locale;

  const when = (iso: string | null): string => {
    if (!iso) return '';
    const d = new Date(iso);
    const day = (x: Date) => userDateTimeFormat('en-CA', { timeZone: TZ }).format(x);
    const today = new Date();
    const diff = Math.round((Date.parse(day(today)) - Date.parse(day(d))) / 86_400_000);
    const time = userDateTimeFormat(fmt, { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
    if (diff === 0) return `${t('today')} ${time}`;
    if (diff === 1) return t('yesterday');
    return userDateTimeFormat(fmt, { timeZone: TZ, day: 'numeric', month: 'short' }).format(d);
  };

  const tabs = [
    { value: 'to_review' as const, label: `${t('tab.to_review')}${queue.data ? ` ${queue.data.counts.toReview}` : ''}` },
    { value: 'reviewed' as const, label: t('tab.reviewed') },
    { value: 'all' as const, label: t('tab.all') },
  ];
  const toReview = queue.data?.counts.toReview;
  const audio = useReviewAudio(review.data?.call.id, review.data?.call.hasRecording ?? false);

  return (
    <RelayPage>
      <CallCentreNav current="qa" />
      <RelayHeader
        title={t('title')}
        count={toReview !== undefined ? t('count', { n: toReview }) : undefined}
        subtitle={<>{t('subtitle')}{queue.data?.scorecard && t('subtitleCard', { name: queue.data.scorecard })}</>}
        actions={
          <>
            <Link href={`/${tenant}/qa/calibrations`} className={cn(relBtn, 'no-underline')}><QaIcon size={16} strokeWidth={2} aria-hidden />{t('calibration')}</Link>
            <button
              type="button"
              className={relBtn}
              disabled={!review.data?.call.hasRecording}
              onClick={() => void audio.download(`${review.data?.call.ref ?? 'call'}.audio`).then((ok) => { if (!ok) notify.error(t('downloadFail')); })}
            >
              <DownloadIcon size={16} strokeWidth={2} aria-hidden />{t('download')}
            </button>
          </>
        }
      />

      <div className="grid grid-cols-[280px_minmax(0,1fr)_340px] items-start gap-5 max-xl:grid-cols-[280px_minmax(0,1fr)] max-lg:grid-cols-1">
        <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-4 shadow-[0_0_0_1px_var(--k-ring)]">
          <div className="flex flex-col gap-3">
            <Seg options={tabs} value={tab} onChange={setTab} label={t('queueLabel')} className="self-start" />
            <label className="flex h-8 items-center gap-2 rounded-[8px] px-3 text-[13px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]">
              <FilterIcon size={14} strokeWidth={2} aria-hidden />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
            </label>
          </div>
          {queue.isLoading ? <Skeleton className="h-40" /> : items.length === 0 ? (
            <EmptyState title={t('queueEmpty')} description={t('queueEmptyHint')} />
          ) : (
            <div className="flex flex-col">
              {items.map((i) => {
                const on = i.evaluationId !== null && i.evaluationId === sel;
                return (
                  <button
                    key={keyOf(i)}
                    type="button"
                    aria-current={on ? 'true' : undefined}
                    disabled={start.isPending}
                    onClick={() => (i.evaluationId ? setSel(i.evaluationId) : start.mutate(i.callId))}
                    className={cn('flex flex-col gap-1.5 rounded-r-[10px] p-3 text-left text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'bg-jade-tint shadow-[inset_2px_0_0_var(--k-jade)]' : 'shadow-[inset_0_-1px_0_var(--k-divider)] hover:bg-surface-sunken')}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-[14px] font-semibold">{i.agentName ?? t('noAgent')}</span>
                      <span className="flex flex-none items-center gap-2">{i.evaluationId === null && <Pill tone="neutral">{t('status.NOT_SCORED')}</Pill>}<span className="font-mono text-[12px] text-slate">{i.ref}</span></span>
                    </span>
                    <span className="text-[12px] text-slate tabular-nums">{[i.queue, i.durationSeconds !== null ? clock(i.durationSeconds) : null, when(i.startedAt)].filter(Boolean).join(' · ')}</span>
                    {i.flags.length > 0 && (
                      <span className="flex flex-wrap gap-1">
                        {i.flags.map((f) => <span key={f.kind} title={f.evidence?.note} className={cn('inline-flex h-6 flex-none items-center rounded-[3px] px-2 text-[12px] font-medium whitespace-nowrap', FLAG_TONE[f.severity])}>{flagText(f, t)}</span>)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {!sel || !review.data ? (
          <div className="col-span-2 max-xl:col-span-1">{review.isLoading && sel ? <Skeleton className="h-64" /> : <EmptyState title={t('pick')} />}</div>
        ) : (
          <ReviewBody key={review.data.id} r={review.data} audio={audio} fmt={fmt} onSaved={() => {
            const next = items.find((i) => i.evaluationId && i.evaluationId !== review.data!.id);
            if (tab === 'to_review' && next) setSel(next.evaluationId);
          }} />
        )}
      </div>
    </RelayPage>
  );
}

function ReviewBody({ r, audio, fmt, onSaved }: { r: Review; audio: ReturnType<typeof useReviewAudio>; fmt: string; onSaved: () => void }) {
  const t = useTranslations('callCentre.qa');
  const lines = useGet<Line[]>(`/telephony/calls/${r.callId}/transcript`);
  const [answers, setAnswers] = useState<Answers>(r.answers);
  const [text, setText] = useState('');
  const [share, setShare] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const durMs = (r.call.durationSeconds ?? 0) * 1000;
  const editable = r.status === 'DRAFT' || r.status === 'SUBMITTED';
  const questions = r.scorecard.sections.flatMap((s) => s.questions);
  const score = scoreOutOfFive(r.scorecard.sections, answers);
  const agent = r.call.agentName ?? '';
  const flagsWithTime = r.flags.filter((f) => f.atMs !== null);
  const lineList = lines.data ?? [];
  const tint = (i: number): string => {
    const next = lineList[i + 1]?.atMs ?? Infinity;
    const at = lineList[i]?.atMs;
    if (at === undefined) return '';
    const crit = flagsWithTime.some((f) => f.severity === 'critical' && f.atMs! >= at && f.atMs! < next);
    if (crit) return 'bg-status-critical-tint';
    const warn = flagsWithTime.some((f) => f.severity === 'warning' && f.atMs! >= at && f.atMs! < next) || r.coaching.some((n) => n.atMs >= at && n.atMs < next);
    return warn ? 'bg-champagne-tint' : '';
  };

  const startedFmt = (() => {
    if (!r.call.startedAt) return '';
    const d = new Date(r.call.startedAt);
    const day = userDateTimeFormat(fmt, { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(d).replace(',', '');
    const time = userDateTimeFormat(fmt, { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
    return `${day}, ${time}`;
  })();

  const save = useAct(async () => {
    setError(null);
    await patch(`/qa/evaluations/${r.id}`, { answers });
    if (text.trim()) await post(`/qa/evaluations/${r.id}/coaching-notes`, { atMs: audio.ms, body: text.trim(), shared: share });
    if (r.status === 'DRAFT') await post(`/qa/evaluations/${r.id}/submit`);
  }, { success: t('coaching.saved'), onDone: () => { setText(''); onSaved(); } });
  const risk = useAct(() => post(`/qa/evaluations/${r.id}/compliance-risk`, {}), { success: t('score.riskDone') });

  const onSave = () => {
    const missing = questions.some((q) => !(q.id in answers));
    if (r.status === 'DRAFT' && missing) { setError(t('coaching.needScores')); return; }
    save.mutate(undefined, { onError: (e) => setError(((e as { errors?: { message: string }[] }).errors ?? []).map((x) => x.message).join(' ') || null) });
  };

  const chosen = (q: Question, v: AnswerValue) => setAnswers((a) => ({ ...a, [q.id]: v }));
  const clear = (q: Question) => setAnswers((a) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== q.id)));
  const criticalAlerts = r.flags.filter((f) => (f.kind === 'notice_not_played' || f.kind === 'id_check_skipped') && (f.atMs !== null || f.evidence));
  const progress = durMs > 0 ? audio.ms / durMs : 0;
  const bars = audio.peaks ?? Array.from({ length: BARS }, () => 0);
  const playedBars = Math.round(progress * BARS);
  const metric = (label: string, value: string) => (
    <span className="flex flex-col items-end gap-0.5 pl-4">
      <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{label}</span>
      <span className="font-mono text-[14px] font-semibold">{value}</span>
    </span>
  );

  return (
    <>
      <div className="flex min-w-0 flex-col gap-5">
        <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
          <div className="flex flex-wrap items-center gap-3">
            <Disc name={agent || '?'} size={40} />
            <span className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                {r.call.contactName ? t('pair', { agent, contact: r.call.contactName }) : agent}
                <Pill tone={STATUS_TONE[r.status] ?? 'neutral'}>{t(`status.${r.status}`)}</Pill>
              </span>
              <span className="text-[13px] text-slate tabular-nums">
                {[r.call.ref, r.call.queue, t(`direction.${r.call.direction}`), startedFmt, r.call.durationSeconds !== null ? clock(r.call.durationSeconds) : null].filter(Boolean).join(' · ')}
              </span>
            </span>
            {metric(t('mos'), r.call.mos === null ? '—' : r.call.mos.toFixed(1))}
            {metric(t('jitter'), r.call.jitterMs === null ? '—' : t('ms', { n: r.call.jitterMs }))}
            {metric(t('loss'), r.call.packetLossPct === null ? '—' : `${r.call.packetLossPct.toFixed(1)}%`)}
          </div>

          <div
            role="slider"
            tabIndex={0}
            aria-label={t('player.seek')}
            aria-valuemin={0}
            aria-valuemax={Math.round(durMs / 1000)}
            aria-valuenow={Math.round(audio.ms / 1000)}
            aria-valuetext={`${mmss(audio.ms)} / ${mmss(durMs)}`}
            onKeyDown={(e) => { if (e.key === 'ArrowRight') void audio.seek(Math.min(durMs, audio.ms + 5000)); if (e.key === 'ArrowLeft') void audio.seek(Math.max(0, audio.ms - 5000)); }}
            onClick={(e) => { const box = e.currentTarget.getBoundingClientRect(); void audio.seek(Math.round(((e.clientX - box.left) / box.width) * durMs)); }}
            className="relative flex h-10 cursor-pointer items-center gap-0.5 px-1 outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {bars.map((p, i) => <span key={i} className={cn('flex-1 rounded-[1px]', i < playedBars ? 'bg-jade' : 'bg-ring-control')} style={{ height: audio.peaks ? Math.max(4, Math.round(p * 28)) : 4 }} />)}
            {durMs > 0 && [...flagsWithTime.map((f) => ({ at: f.atMs!, tone: MARK[f.severity] })), ...r.coaching.map((n) => ({ at: n.atMs, tone: MARK.info }))].map((m, i) => (
              <span key={i} aria-hidden className={cn('absolute -top-1 -bottom-1 w-0.5', m.tone)} style={{ left: `${Math.min(99, (m.at / durMs) * 100)}%` }} />
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              aria-label={audio.playing ? t('player.pause') : t('player.play')}
              disabled={!r.call.hasRecording || audio.state === 'loading'}
              onClick={() => (audio.playing ? audio.pause() : void audio.play())}
              className="flex size-9 items-center justify-center rounded-full border-0 bg-jade text-white outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 disabled:opacity-50"
            >
              {audio.playing ? <PauseIcon size={14} strokeWidth={2.2} aria-hidden /> : <PlayIcon size={14} strokeWidth={2.2} aria-hidden />}
            </button>
            <span className="font-mono text-[13px] whitespace-nowrap">{mmss(audio.ms)} / {mmss(durMs)}</span>
            <Seg<Channel>
              label={t('player.channels')}
              value={audio.channel}
              onChange={audio.setChannel}
              options={[{ value: 'both', label: t('player.both') }, { value: 'customer', label: t('player.customer') }, { value: 'agent', label: t('player.agent') }]}
              className={cn(!audio.stereo && audio.state === 'ready' && 'opacity-50')}
            />
            <span className="flex-1" />
            <Seg<string> label={t('player.speeds')} value={String(audio.speed)} onChange={(v) => audio.setSpeed(Number(v))} options={SPEEDS.map((s) => ({ value: String(s), label: `${s}×` }))} />
          </div>
          {(!r.call.hasRecording || audio.state === 'forbidden' || audio.state === 'unavailable') && (
            <p className="m-0 text-[13px] text-slate">{!r.call.hasRecording ? t('player.noRecording') : audio.state === 'forbidden' ? t('player.forbidden') : t('player.unavailable')}</p>
          )}
          {audio.state === 'ready' && !audio.stereo && <p className="m-0 text-[13px] text-slate">{t('player.mono')}</p>}
          {criticalAlerts.map((f) => (
            <div key={f.kind} role="alert" className="flex flex-wrap items-center gap-2 rounded-[10px] bg-status-critical-tint px-3 py-2 text-[13px] font-semibold text-status-critical-text">
              <WarningIcon size={14} strokeWidth={2.2} aria-hidden />
              <span className="min-w-0 flex-1">{f.atMs !== null && !f.evidence ? t(`alert.${f.kind}`, { time: mmss(f.atMs) }) : t(`alert.${f.kind}_found`)}</span>
              {f.atMs !== null && <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-status-critical-text underline" onClick={() => void audio.seek(f.atMs!)}>{t('alert.jump', { time: mmss(f.atMs) })}</button>}
              {f.evidence?.expected && (
                <span className="flex basis-full flex-col gap-0.5 text-[12px] font-normal">
                  <span>{t('alert.expected', { text: f.evidence.expected })}</span>
                  <span>{f.evidence.closest ? t('alert.closest', { text: f.evidence.closest.text }) : t('alert.nothingClose')}</span>
                </span>
              )}
            </div>
          ))}
        </section>

        <section className="flex min-w-0 flex-col gap-2 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
          <div className="flex items-center justify-between gap-3">
            <h2 className="m-0 text-lg font-semibold">{t('transcript.title')}</h2>
            <span className="text-[13px] text-slate">{t('transcript.note')}</span>
          </div>
          {lines.isLoading ? <Skeleton className="h-24" /> : lineList.length === 0 ? (
            <p className="m-0 text-[14px] text-slate">{t('transcript.empty')}</p>
          ) : lineList.map((l, i) => (
            <div key={i} className={cn('-mx-3 grid grid-cols-[48px_80px_minmax(0,1fr)] gap-3 rounded-[8px] px-3 py-2 text-[14px] leading-normal max-sm:grid-cols-[44px_minmax(0,1fr)]', tint(i))}>
              {typeof l.atMs === 'number' ? (
                <button type="button" onClick={() => void audio.seek(l.atMs!)} className="cursor-pointer border-0 bg-transparent p-0 text-left font-mono text-[13px] text-jade-link hover:underline">{mmss(l.atMs)}</button>
              ) : <span />}
              <span className="font-semibold text-slate-strong">{t(`transcript.${l.speaker}`)}</span>
              <span className="max-sm:col-start-2">{l.text}</span>
            </div>
          ))}
        </section>
      </div>

      <div className="flex flex-col gap-5 max-xl:col-span-2 max-lg:col-span-1">
        <section className="flex min-w-0 flex-col gap-4 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
          <div className="flex items-baseline justify-between">
            <h2 className="m-0 text-lg font-semibold">{t('score.title')}</h2>
            <span className="text-2xl font-semibold tabular-nums">{score === null ? t('score.none') : score.toFixed(1)}<span className="text-[14px] font-normal text-slate">{t('score.soFar')}</span></span>
          </div>
          {questions.map((q) => {
            const v = answers[q.id];
            const key = answerKey(q, v);
            const options = q.type === 'yesno' ? [{ k: 'yes', label: t('score.yes'), val: true as AnswerValue }, { k: 'no', label: t('score.no'), val: false as AnswerValue }] : Array.from({ length: q.max }, (_, i) => ({ k: String(i + 1), label: String(i + 1), val: (i + 1) as AnswerValue }));
            return (
              <div key={q.id} className="flex flex-col gap-1.5">
                <span className="flex items-baseline justify-between gap-2 text-[14px] font-medium">
                  {q.text}
                  {v === undefined || v === null ? (
                    <button type="button" disabled={!editable} onClick={() => (v === null ? clear(q) : chosen(q, null))} className="cursor-pointer border-0 bg-transparent p-0 text-[13px] font-normal text-slate disabled:cursor-default">
                      {v === null ? t('score.notApplicable') : t('score.notScored')}
                    </button>
                  ) : (
                    <span className="text-[13px] font-normal text-slate">{q.type === 'yesno' ? (v ? t('score.yes') : t('score.no')) : t('score.of', { v: String(v), max: q.max })}</span>
                  )}
                </span>
                <div role="radiogroup" aria-label={q.text} className="flex gap-1">
                  {options.map((o) => (
                    <button
                      key={o.k}
                      type="button"
                      role="radio"
                      aria-checked={key === o.k}
                      disabled={!editable}
                      onClick={() => chosen(q, o.val)}
                      className={cn('flex h-8 flex-1 items-center justify-center rounded-[6px] border-0 text-[13px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-focus', key === o.k ? 'bg-jade text-white' : 'bg-transparent text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken')}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                {r.notes[q.id] && <span className="text-[12px] text-slate">{r.notes[q.id]}</span>}
              </div>
            );
          })}
          <button
            type="button"
            disabled={risk.isPending || !!r.complianceRisk || risk.isSuccess}
            onClick={() => risk.mutate(undefined)}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-[10px] border-0 bg-status-critical-tint text-[14px] font-semibold text-status-critical-text outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60"
          >
            <WarningIcon size={14} strokeWidth={2} aria-hidden />
            {r.complianceRisk || risk.isSuccess ? t('score.riskRaised') : t('score.risk')}
          </button>
        </section>

        <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
          <h2 className="m-0 text-lg font-semibold">{t('coaching.title')}</h2>
          {r.coaching.map((n) => (
            <div key={n.id} className="flex gap-2 text-[13px] leading-normal">
              <button type="button" onClick={() => void audio.seek(n.atMs)} className="h-fit cursor-pointer border-0 bg-transparent p-0 font-mono text-jade-link hover:underline">{mmss(n.atMs)}</button>
              <span>{n.body}</span>
            </div>
          ))}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={!editable}
            placeholder={t('coaching.placeholder', { time: mmss(audio.ms) })}
            aria-label={t('coaching.title')}
            className="min-h-[72px] resize-none rounded-[10px] bg-surface px-3 py-2 text-[14px] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none placeholder:text-slate focus:shadow-[inset_0_0_0_2px_var(--k-focus)]"
          />
          <label className="flex cursor-pointer items-center gap-2 text-[13px]">
            <button
              type="button"
              role="checkbox"
              aria-checked={share}
              onClick={() => setShare(!share)}
              className={cn('flex size-4 flex-none items-center justify-center rounded-[3px] border-0 p-0 text-white outline-none focus-visible:ring-2 focus-visible:ring-focus', share ? 'bg-jade' : 'bg-transparent shadow-[inset_0_0_0_1px_var(--k-ring-control)]')}
            >
              {share && <CheckIcon size={11} strokeWidth={3} aria-hidden />}
            </button>
            <span onClick={() => setShare(!share)}>{t('coaching.share', { name: firstName(agent) })}</span>
          </label>
          {error && <p role="alert" className="m-0 text-[13px] text-status-critical-text">{error}</p>}
          <button
            type="button"
            disabled={!editable || save.isPending}
            onClick={onSave}
            className="inline-flex h-10 items-center justify-center rounded-[10px] border-0 bg-jade px-4 text-[14px] font-semibold whitespace-nowrap text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 disabled:opacity-50"
          >
            {t('coaching.save')}
          </button>
        </section>
      </div>
    </>
  );
}
