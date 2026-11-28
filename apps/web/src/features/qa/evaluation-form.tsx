'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { Banner, Button, CheckIcon, Field, Input, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { patch, post, useAct, useGet } from '@/features/telephony/hooks';
import { RecordingPlayer } from '@/features/telephony/recording-player';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { QaNav } from './qa-nav';
import { previewScore, type Answers, type AnswerValue, type Question, type Section } from './scoring';

type Detail = {
  id: string; callId: string; status: string; answers: Answers; score: number | null; passed: boolean | null; aiGenerated: boolean; feedback: string | null; coachingNotes: string | null;
  scorecard: { name: string; passMark: number; sections: Section[] };
  disputes: { id: string; status: string; reason: string; resolutionNote: string | null }[];
};
type Line = { speaker: 'agent' | 'customer'; text: string; atMs?: number };

const eyebrow = 'text-xs font-medium tracking-[0.06em] text-slate uppercase';
const toKey = (q: Question, v: AnswerValue | undefined): string => (v === undefined ? '' : v === null ? 'na' : q.type === 'yesno' ? (v ? 'yes' : 'no') : String(v));
const fromKey = (q: Question, s: string): AnswerValue => (s === 'na' ? null : q.type === 'yesno' ? s === 'yes' : Number(s));
/** Points a question is worth, and what the current answer earns (N/A earns and costs nothing). */
const pointsOf = (q: Question, v: AnswerValue | undefined): { earned: number; of: number } => {
  if (v === undefined || v === null) return { earned: 0, of: v === null ? 0 : q.weight };
  return { earned: Math.round((q.type === 'yesno' ? (v === true ? 1 : 0) : (v as number) / q.max) * q.weight * 100) / 100, of: q.weight };
};
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

function Answer({ q, value, onChange, disabled }: { q: Question; value: AnswerValue | undefined; onChange: (v: AnswerValue) => void; disabled: boolean }) {
  const t = useTranslations('qa.form');
  const cur = toKey(q, value);
  if (q.type === 'yesno') {
    return (
      <div role="radiogroup" aria-label={q.text} className="inline-flex gap-0.5 rounded-[8px] bg-seg-track p-0.5">
        {[['yes', t('yes')], ['no', t('no')], ['na', t('naShort')]].map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={cur === k} disabled={disabled} onClick={() => onChange(fromKey(q, k!))} className={`rounded-[6px] px-[9px] py-[3px] text-[12.5px] ${cur === k ? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgb(16_24_40/0.08)]' : 'text-slate-strong'}`}>{label}</button>
        ))}
      </div>
    );
  }
  return (
    <div role="radiogroup" aria-label={q.text} className="inline-flex gap-[3px]">
      {Array.from({ length: q.max + 1 }, (_, i) => String(i)).concat('na').map((k) => (
        <button key={k} type="button" role="radio" aria-checked={cur === k} disabled={disabled} onClick={() => onChange(fromKey(q, k))} className={`flex h-[26px] min-w-[26px] items-center justify-center rounded-[6px] px-1 text-[12.5px] tabular-nums ${cur === k ? 'bg-ink font-semibold text-fg-on-primary' : 'text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]'}`}>{k === 'na' ? t('naShort') : k}</button>
      ))}
    </div>
  );
}

function Transcript({ callId }: { callId: string }) {
  const t = useTranslations('qa.form');
  const lines = useGet<Line[]>(`/telephony/calls/${callId}/transcript`);
  return (
    <section aria-label={t('transcript')} className="flex flex-col gap-1">
      <span className={eyebrow}>{t('transcript')}</span>
      {lines.data?.length ? (
        <ol className="mt-2 flex flex-col">
          {lines.data.map((l, i) => (
            <li key={i} className="grid grid-cols-[48px_minmax(0,1fr)] gap-3 py-2.5">
              <span className="pt-0.5 font-mono text-xs text-jade-text">{l.atMs !== undefined ? clock(l.atMs) : ''}</span>
              <span className="flex flex-col gap-1">
                <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold"><span aria-hidden className={`size-2 rounded-[2px] ${l.speaker === 'agent' ? 'bg-chart-1' : 'bg-chart-3'}`} />{l.speaker === 'agent' ? t('agent') : t('customer')}</span>
                <span className="text-[14px] leading-[1.55]">{l.text}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : <p className="mt-2 text-[13px] text-slate">{lines.isLoading ? '' : t('noTranscript')}</p>}
    </section>
  );
}

export function EvaluationPage({ id }: { id: string }) {
  const t = useTranslations('qa.form');
  const ev = useGet<Detail>(`/qa/evaluations/${id}`);
  const [answers, setAnswers] = useState<Answers>({});
  const [feedback, setFeedback] = useState('');
  const [coaching, setCoaching] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => {
    if (!ev.data) return;
    setAnswers(ev.data.answers);
    setFeedback(ev.data.feedback ?? '');
    setCoaching(ev.data.coachingNotes ?? '');
  }, [ev.data]);
  const onErr = (e: unknown) => setErrors(((e as { errors?: { message: string }[] }).errors ?? []).map((x) => x.message));
  const save = useAct(() => patch(`/qa/evaluations/${id}`, { answers, feedback, coachingNotes: coaching }), { success: t('saved') });
  const submit = useAct(() => post(`/qa/evaluations/${id}/submit`), { success: t('submitted') });
  const dispute = useAct(() => post(`/qa/evaluations/${id}/dispute`, { reason }), { success: t('disputed'), onDone: () => setReason('') });
  const sections = ev.data?.scorecard.sections;
  const live = useMemo(() => (sections ? previewScore(sections, answers) : { score: 0, autoFailed: false, unanswered: 0 }), [sections, answers]);
  if (ev.isLoading || !ev.data) return <Skeleton className="m-6 h-40" />;
  const d = ev.data;
  const editable = d.status === 'DRAFT';
  const pass = !live.autoFailed && live.score >= d.scorecard.passMark;
  const autoRules = d.scorecard.sections.flatMap((s) => s.questions).filter((q) => q.autoFail).length;
  const doSubmit = () => save.mutate(undefined, { onSuccess: () => submit.mutate(undefined, { onError: onErr }) });

  return (
    <div className="flex h-full flex-col bg-surface">
      <BreadcrumbSlot><span className="font-medium">{d.scorecard.name}</span></BreadcrumbSlot>
      <header className="flex flex-wrap items-center gap-3 border-b border-ring px-6 py-3.5 [--k-ctl-h:36px] [--k-ctl-h-sm:36px]">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[20px] font-semibold">{d.scorecard.name}</h1>
            {d.aiGenerated && <Tag color="purple">{t('aiBadge')}</Tag>}
            <span className="inline-flex h-[22px] items-center gap-[5px] rounded-[3px] bg-tag-stone px-[7px] text-[12.5px] font-semibold text-tag-stone-fg"><span aria-hidden className="size-1.5 rounded-full bg-tag-stone-dot" />{editable ? t('draft') : d.status}</span>
          </div>
          <span className="text-[13px] text-slate">{t('callRef', { id: d.callId.slice(0, 8) })}</span>
        </div>
        {editable && (
          <>
            <Button variant="secondary" loading={save.isPending} onClick={() => save.mutate(undefined)}>{t('save')}</Button>
            <Button variant="primary" loading={submit.isPending} onClick={doSubmit}>{t('submit')}</Button>
          </>
        )}
      </header>
      <div className="border-b border-divider px-6 py-2 [&>nav]:border-0 [&>nav]:pb-0"><QaNav /></div>
      <div className="flex min-h-0 flex-1">
        <section className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
          <div className="rounded-[12px] p-4 shadow-[inset_0_0_0_1px_var(--k-ring)]"><RecordingPlayer callId={d.callId} /></div>
          <Transcript callId={d.callId} />
        </section>
        <aside className="flex w-[420px] shrink-0 flex-col overflow-y-auto border-l border-ring bg-surface px-[22px] pt-[18px] pb-6">
          <div className="flex items-end justify-between gap-3 border-b border-divider pb-3">
            <div className="flex flex-col gap-0.5">
              <span className={eyebrow}>{t('runningScore')}</span>
              <span className="text-[34px] leading-[1.05] font-semibold tracking-[-0.02em] tabular-nums" data-testid="live-score" aria-live="polite">{Math.round(live.score)}<span className="text-base font-medium text-slate"> / 100</span></span>
              <span className={`text-[12.5px] font-semibold ${live.autoFailed ? 'text-status-critical-text' : pass ? 'text-jade-text' : 'text-champagne-text'}`}>{live.autoFailed ? t('autoFailed') : pass ? t('pass') : t('fail')} · {t('threshold', { n: d.scorecard.passMark })}</span>
            </div>
            <span className="inline-flex items-center gap-1.5 text-[12.5px] text-slate-strong"><CheckIcon size={13} strokeWidth={2.6} />{live.autoFailed ? t('autoFailed') : t('noAutoFail', { n: autoRules })}</span>
          </div>
          {d.aiGenerated && editable && <div className="pt-3"><Banner tone="info">{t('aiHint')}</Banner></div>}
          {d.scorecard.sections.map((s) => {
            const pts = s.questions.map((q) => pointsOf(q, answers[q.id]));
            return (
              <div key={s.id}>
                <div className="flex justify-between border-b border-ring pt-3.5 pb-1.5 text-[11px] font-semibold tracking-[0.08em] text-slate"><span className="uppercase">{s.title}</span><span className="tracking-normal tabular-nums">{pts.reduce((a, p) => a + p.earned, 0)} / {pts.reduce((a, p) => a + p.of, 0)}</span></div>
                {s.questions.map((q, i) => (
                  <div key={q.id} className="flex flex-col gap-1.5 border-b border-divider py-2.5">
                    <span className="flex items-start gap-2 text-[13.5px] leading-[1.4]"><span className="flex-1">{q.text}</span>{q.autoFail && <span className="h-[18px] flex-none rounded-[3px] px-[5px] text-[11px] leading-[18px] font-semibold text-status-critical-text shadow-[inset_0_0_0_1px_var(--k-status-critical)]">{t('autoFailTag')}</span>}</span>
                    <span className="flex items-center gap-2">
                      <Answer q={q} value={answers[q.id]} disabled={!editable} onChange={(v) => setAnswers({ ...answers, [q.id]: v })} />
                      <span className="ml-auto text-[12.5px] text-slate tabular-nums">{pts[i]!.earned} / {pts[i]!.of}</span>
                    </span>
                  </div>
                ))}
              </div>
            );
          })}
          <div className="mt-4 flex flex-col gap-3">
            <Field label={t('feedback')}>{(fid) => <Textarea id={fid} rows={3} value={feedback} disabled={!editable} onChange={(e) => setFeedback(e.target.value)} />}</Field>
            <Field label={t('coaching')}>{(fid) => <Textarea id={fid} rows={3} value={coaching} disabled={!editable} onChange={(e) => setCoaching(e.target.value)} />}</Field>
            {errors.length > 0 && <Banner tone="danger">{errors.map((e) => <div key={e}>{e}</div>)}</Banner>}
            {d.disputes.map((x) => <Banner key={x.id} tone={x.status === 'OPEN' ? 'warning' : 'info'} title={`${t('dispute')}: ${x.status}`}>{x.reason}{x.resolutionNote ? ` — ${x.resolutionNote}` : ''}</Banner>)}
            {d.status === 'SUBMITTED' && (
              <div className="flex flex-col gap-2 border-t border-divider pt-3">
                <span className={eyebrow}>{t('raiseDispute')}</span>
                <Input aria-label={t('disputeReason')} placeholder={t('disputeReason')} value={reason} onChange={(e) => setReason(e.target.value)} />
                <div><Button disabled={reason.trim().length < 3} loading={dispute.isPending} onClick={() => dispute.mutate(undefined)}>{t('sendDispute')}</Button></div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
