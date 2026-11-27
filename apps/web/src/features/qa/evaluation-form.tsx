'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Banner, Button, Card, Field, Input, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { patch, post, useAct, useGet } from '@/features/telephony/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { QaNav } from './qa-nav';
import { previewScore, type Answers, type AnswerValue, type Question, type Section } from './scoring';

type Detail = {
  id: string; callId: string; status: string; answers: Answers; score: number | null; passed: boolean | null; aiGenerated: boolean; feedback: string | null; coachingNotes: string | null;
  scorecard: { name: string; passMark: number; sections: Section[] };
  disputes: { id: string; status: string; reason: string; resolutionNote: string | null }[];
};

const toChoice = (q: Question, v: AnswerValue | undefined): string => (v === undefined ? '' : v === null ? 'na' : q.type === 'yesno' ? (v ? 'yes' : 'no') : String(v));
const fromChoice = (q: Question, s: string): AnswerValue => (s === 'na' ? null : q.type === 'yesno' ? s === 'yes' : Number(s));

function QuestionRow({ q, value, onChange, disabled }: { q: Question; value: AnswerValue | undefined; onChange: (v: AnswerValue) => void; disabled: boolean }) {
  const t = useTranslations('qa.form');
  const opts = q.type === 'yesno' ? [{ value: 'yes', label: t('yes') }, { value: 'no', label: t('no') }] : Array.from({ length: q.max + 1 }, (_, i) => ({ value: String(i), label: String(i) }));
  return (
    <Field label={`${q.text}${q.autoFail ? ` (${t('autoFail')})` : ''}`}>
      {(id) => <Select id={id} disabled={disabled} value={toChoice(q, value)} onValueChange={(s) => onChange(fromChoice(q, s))} placeholder={t('answer')} options={[...opts, { value: 'na', label: t('na') }]} />}
    </Field>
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
  if (ev.isLoading || !ev.data) return <Skeleton className="m-6 h-40" />;
  const d = ev.data;
  const editable = d.status === 'DRAFT';
  const live = previewScore(d.scorecard.sections, answers);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{d.scorecard.name}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{d.scorecard.name}</h1>
      <QaNav />
      <div className="flex items-center gap-2">
        {d.aiGenerated && <Tag color="purple">{t('aiBadge')}</Tag>}
        <Tag>{d.status}</Tag>
        <span className="ml-auto text-lg font-semibold" data-testid="live-score" aria-live="polite">{live.score}%</span>
        <Tag color={live.autoFailed ? 'red' : live.score >= d.scorecard.passMark ? 'green' : 'amber'}>{live.autoFailed ? t('autoFailed') : live.score >= d.scorecard.passMark ? t('pass') : t('fail')}</Tag>
      </div>
      {d.aiGenerated && editable && <Banner tone="info">{t('aiHint')}</Banner>}
      {d.scorecard.sections.map((s) => (
        <Card key={s.id} className="flex flex-col gap-2">
          <h2 className="text-md font-semibold">{s.title}</h2>
          {s.questions.map((q) => <QuestionRow key={q.id} q={q} value={answers[q.id]} disabled={!editable} onChange={(v) => setAnswers({ ...answers, [q.id]: v })} />)}
        </Card>
      ))}
      <Field label={t('feedback')}>{(fid) => <Textarea id={fid} rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} />}</Field>
      <Field label={t('coaching')}>{(fid) => <Textarea id={fid} rows={3} value={coaching} onChange={(e) => setCoaching(e.target.value)} />}</Field>
      {errors.length > 0 && <Banner tone="danger">{errors.map((e) => <div key={e}>{e}</div>)}</Banner>}
      {editable && (
        <div className="flex gap-2">
          <Button loading={save.isPending} onClick={() => save.mutate(undefined)}>{t('save')}</Button>
          <Button variant="primary" loading={submit.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => submit.mutate(undefined, { onError: onErr }) })}>{t('submit')}</Button>
        </div>
      )}
      {d.disputes.map((x) => <Banner key={x.id} tone={x.status === 'OPEN' ? 'warning' : 'info'} title={`${t('dispute')}: ${x.status}`}>{x.reason}{x.resolutionNote ? ` — ${x.resolutionNote}` : ''}</Banner>)}
      {d.status === 'SUBMITTED' && (
        <Card className="flex flex-col gap-2">
          <h2 className="text-md font-semibold">{t('raiseDispute')}</h2>
          <Input aria-label={t('disputeReason')} placeholder={t('disputeReason')} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div><Button disabled={reason.trim().length < 3} loading={dispute.isPending} onClick={() => dispute.mutate(undefined)}>{t('sendDispute')}</Button></div>
        </Card>
      )}
    </div>
  );
}
