'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Checkbox, Input, Select, Skeleton } from '@kasuwa/ui';
import { post, patch, useAct, useGet } from '@/features/telephony/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { QaNav } from './qa-nav';
import { blankQuestion, blankSection, type Section } from './scoring';

export type Scorecard = { id: string; name: string; passMark: number; active: boolean; sections: Section[] };

export function ScorecardBuilder({ initial }: { initial?: Scorecard }) {
  const t = useTranslations('qa.scorecards');
  const [name, setName] = useState(initial?.name ?? '');
  const [passMark, setPassMark] = useState(initial?.passMark ?? 80);
  const [sections, setSections] = useState<Section[]>(initial?.sections ?? [blankSection('s1')]);
  const [errs, setErrs] = useState<string[]>([]);
  const body = { name, passMark, sections };
  const save = useAct(() => (initial ? patch(`/qa/scorecards/${initial.id}`, body) : post('/qa/scorecards', body)), {
    success: t('saved'),
    onDone: () => { if (!initial) { setName(''); setSections([blankSection('s1')]); } setErrs([]); },
  });
  const setSec = (i: number, p: Partial<Section>) => setSections(sections.map((s, j) => (j === i ? { ...s, ...p } : s)));
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <Input aria-label={t('name')} placeholder={t('name')} value={name} onChange={(e) => setName(e.target.value)} />
        <Input aria-label={t('passMark')} type="number" min={0} max={100} className="w-28" value={passMark} onChange={(e) => setPassMark(Number(e.target.value) || 0)} />
      </div>
      {sections.map((s, i) => (
        <div key={s.id} className="flex flex-col gap-2 rounded border border-border p-2">
          <div className="flex gap-2">
            <Input aria-label={t('sectionTitle')} placeholder={t('sectionTitle')} value={s.title} onChange={(e) => setSec(i, { title: e.target.value })} />
            <Input aria-label={t('sectionWeight')} type="number" min={0} className="w-24" value={s.weight} onChange={(e) => setSec(i, { weight: Number(e.target.value) || 0 })} />
            <Button size="sm" variant="ghost" onClick={() => setSections(sections.filter((_, j) => j !== i))}>{t('remove')}</Button>
          </div>
          {s.questions.map((q, k) => {
            const setQ = (p: Partial<typeof q>) => setSec(i, { questions: s.questions.map((x, m) => (m === k ? { ...x, ...p } : x)) });
            return (
              <div key={q.id} className="flex flex-wrap items-center gap-2 pl-3">
                <Input aria-label={t('question')} placeholder={t('question')} value={q.text} onChange={(e) => setQ({ text: e.target.value })} />
                <Select aria-label={t('type')} value={q.type} onValueChange={(v) => setQ({ type: v as 'yesno' | 'scale' })} options={[{ value: 'yesno', label: t('yesno') }, { value: 'scale', label: t('scale') }]} />
                {q.type === 'scale' && <Input aria-label={t('max')} type="number" min={1} max={10} className="w-20" value={q.max} onChange={(e) => setQ({ max: Number(e.target.value) || 5 })} />}
                <Input aria-label={t('weight')} type="number" min={0} className="w-20" value={q.weight} onChange={(e) => setQ({ weight: Number(e.target.value) || 0 })} />
                <Checkbox checked={q.autoFail} onCheckedChange={(v) => setQ({ autoFail: v === true })} label={t('autoFail')} />
                <Button size="sm" variant="ghost" onClick={() => setSec(i, { questions: s.questions.filter((_, m) => m !== k) })}>{t('remove')}</Button>
              </div>
            );
          })}
          <div><Button size="sm" onClick={() => setSec(i, { questions: [...s.questions, blankQuestion(`${s.id}q${s.questions.length + 1}${Date.now() % 1000}`)] })}>{t('addQuestion')}</Button></div>
        </div>
      ))}
      {errs.length > 0 && <Banner tone="danger">{errs.map((e) => <div key={e}>{e}</div>)}</Banner>}
      <div className="flex gap-2">
        <Button onClick={() => setSections([...sections, blankSection(`s${sections.length + 1}${Date.now() % 1000}`)])}>{t('addSection')}</Button>
        <Button variant="primary" disabled={!name} loading={save.isPending} onClick={() => save.mutate(undefined, { onError: (e) => setErrs(((e as { errors?: { field: string; message: string }[] }).errors ?? []).map((x) => `${x.field}: ${x.message}`)) })}>{t('save')}</Button>
      </div>
    </Card>
  );
}

export function ScorecardsPage() {
  const t = useTranslations('qa.scorecards');
  const cards = useGet<Scorecard[]>('/qa/scorecards');
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <QaNav />
      {cards.isLoading ? <Skeleton className="h-20" /> : cards.data?.map((c) => <ScorecardBuilder key={c.id} initial={c} />)}
      <h2 className="text-md font-semibold">{t('new')}</h2>
      <ScorecardBuilder />
    </div>
  );
}
