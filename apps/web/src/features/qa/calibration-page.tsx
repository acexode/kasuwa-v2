'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { post, useAct, useGet } from '@/features/telephony/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { QaNav } from './qa-nav';
import type { Scorecard } from './scorecards-page';

type Report = { evaluators: number; meanScore: number | null; stdDev: number | null; range: number | null; questions: { id: string; text: string; spread: number; values: (number | null)[]; flagged: boolean }[] };
type Calibration = { id: string; name: string; status: string; pending: number; evaluations: { id: string; evaluatorId: string | null; status: string; score: number | null }[]; report: Report };

const showValue = (v: number | null, binary: boolean, t: ReturnType<typeof useTranslations>) => (v === null ? '–' : binary ? (v >= 0.5 ? t('yes') : t('no')) : `${Math.round(v * 100)}%`);
const eyebrow = 'text-[11px] font-semibold tracking-[0.08em] text-slate uppercase';

export function CalibrationView({ id }: { id: string }) {
  const t = useTranslations('qa.calibration');
  const cal = useGet<Calibration>(`/qa/calibrations/${id}`);
  const close = useAct(() => post(`/qa/calibrations/${id}/close`), { success: t('closed') });
  if (cal.isLoading || !cal.data) return <Skeleton className="h-24" />;
  const c = cal.data;
  const qs = c.report.questions;
  const agreed = qs.length ? Math.round((qs.filter((q) => !q.flagged && q.spread === 0).length / qs.length) * 100) : 0;
  const scores = c.evaluations.map((e) => e.score).filter((x): x is number => x !== null);
  const flagged = qs.filter((q) => q.flagged);
  const cols = c.evaluations.length || qs[0]?.values.length || 0;
  const modal = (vals: (number | null)[]) => { const m = new Map<number | null, number>(); vals.forEach((v) => m.set(v, (m.get(v) ?? 0) + 1)); return [...m.entries()].sort((x, y) => y[1] - x[1])[0]?.[0]; };
  return (
    <div className="flex flex-col bg-surface" data-testid="calibration">
      <header className="flex flex-wrap items-center gap-3 border-b border-ring px-6 py-3.5 [--k-ctl-h:36px]">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-[20px] font-semibold">{c.name}</h2>
            <span className={`inline-flex h-[22px] items-center gap-[5px] rounded-[3px] px-[7px] text-[12.5px] font-semibold ${flagged.length ? 'bg-tag-clay text-tag-clay-fg' : 'bg-tag-stone text-tag-stone-fg'}`}><span aria-hidden className="size-1.5 rounded-full bg-current opacity-70" />{c.status === 'OPEN' && flagged.length ? t('needsDiscussion') : c.status}</span>
          </div>
          <span className="text-[13px] text-slate">{t('pending', { count: c.pending })}</span>
        </div>
        {c.status === 'OPEN' && <Button variant="primary" onClick={() => close.mutate(undefined)}>{t('close')}</Button>}
      </header>
      <div className="flex items-start gap-8 px-6 py-5 max-lg:flex-col">
        <div className="min-w-0 flex-1">
          {c.report.evaluators > 0 && (
            <p className="mb-4 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[14px] text-slate-strong">
              <span className="text-[34px] leading-none font-semibold tracking-[-0.02em] text-ink tabular-nums">{agreed}%</span>
              <span>{t('agreed')}</span>
              {scores.length > 0 && <span>{t('range', { min: Math.min(...scores), max: Math.max(...scores) })}</span>}
              <span className="sr-only">{t('summary', { mean: c.report.meanScore ?? 0, sd: c.report.stdDev ?? 0, range: c.report.range ?? 0 })}</span>
            </p>
          )}
          <div className="overflow-hidden rounded-[12px] shadow-[inset_0_0_0_1px_var(--k-ring)]">
            <div className="grid items-end gap-0 border-b border-ring px-3 py-3 text-center text-[12px] text-slate" style={{ gridTemplateColumns: `minmax(180px,1.6fr) repeat(${cols}, minmax(70px,1fr)) 110px` }}>
              <span className="text-left text-[11px] font-semibold tracking-[0.08em] uppercase">{t('question')}</span>
              {Array.from({ length: cols }, (_, i) => (
                <span key={i} className="flex flex-col items-center gap-0.5"><span className="flex size-5 items-center justify-center rounded-full bg-seg-track text-[9px] font-bold text-slate-strong">{String.fromCharCode(65 + i)}</span><span className="text-[13px] font-medium text-ink">{t('evaluator', { n: i + 1 })}</span>{c.evaluations[i]?.status === 'SUBMITTED' ? null : <span>{t('waiting')}</span>}</span>
              ))}
              <span className="text-right text-[11px] font-semibold tracking-[0.08em] uppercase">{t('spread')}</span>
            </div>
            <ul>
              {qs.map((q) => {
                const binary = q.values.every((v) => v === null || v === 0 || v === 1);
                const top = modal(q.values);
                return (
                  <li key={q.id} data-flagged={q.flagged} className={`grid items-center gap-0 border-b border-divider px-3 py-2.5 text-center text-[14px] ${q.flagged ? 'bg-tag-amber/60 shadow-[inset_3px_0_0_var(--k-champagne)]' : ''}`} style={{ gridTemplateColumns: `minmax(180px,1.6fr) repeat(${cols}, minmax(70px,1fr)) 110px` }}>
                    <span className="pr-3 text-left text-[13.5px] leading-[1.3]">{q.text}</span>
                    {q.values.map((v, i) => <span key={i} className={v !== top ? 'font-semibold underline decoration-2 underline-offset-4' : 'text-slate-strong'}>{showValue(v, binary, t)}</span>)}
                    <span className={`text-right text-[13.5px] ${q.flagged ? 'font-semibold text-champagne-text' : 'text-slate'}`}>{q.flagged ? t('disagreeShort') : t('agreedShort')}</span>
                  </li>
                );
              })}
            </ul>
            {scores.length > 0 && (
              <div className="grid items-center border-t border-ink px-3 py-3 text-center text-[15px] font-semibold" style={{ gridTemplateColumns: `minmax(180px,1.6fr) repeat(${cols}, minmax(70px,1fr)) 110px` }}>
                <span className="text-left">{t('total')}</span>
                {Array.from({ length: cols }, (_, i) => <span key={i} className="tabular-nums">{c.evaluations[i]?.score ?? '–'}</span>)}
                <span className="text-right text-[13.5px] font-medium text-slate tabular-nums">{t('pts', { n: Math.max(...scores) - Math.min(...scores) })}</span>
              </div>
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-6 text-[12.5px] text-slate-strong"><span className="inline-flex items-center gap-2"><span aria-hidden className="h-3 w-1 bg-champagne" />{t('legendSpread')}</span><span>{t('legendUnderline')}</span></div>
        </div>
        {flagged.length > 0 && (
          <aside className="flex w-[300px] shrink-0 flex-col gap-3 max-lg:w-full" aria-label={t('settle')}>
            <span className={eyebrow}>{t('settle')}</span>
            {flagged.map((q) => (
              <div key={q.id} className="flex flex-col gap-1 rounded-[10px] px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
                <span className="text-[13.5px] leading-[1.45]">{t('disagreeQuestion', { text: q.text })}</span>
              </div>
            ))}
          </aside>
        )}
      </div>
    </div>
  );
}

export function CalibrationPage() {
  const t = useTranslations('qa.calibration');
  const cards = useGet<Scorecard[]>('/qa/scorecards');
  const [f, setF] = useState({ name: '', callId: '', scorecardId: '', evaluators: '' });
  const [openId, setOpenId] = useState('');
  const create = useAct(() => post<{ id: string }>('/qa/calibrations', { name: f.name, callId: f.callId, scorecardId: f.scorecardId, evaluatorIds: f.evaluators.split(/[\s,]+/).filter(Boolean) }), { onDone: (r) => setOpenId(r.id) });
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <QaNav />
      <Card className="flex flex-col gap-2">
        <div className="grid gap-2 sm:grid-cols-2">
          <Input aria-label={t('name')} placeholder={t('name')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input aria-label={t('callId')} placeholder={t('callId')} value={f.callId} onChange={(e) => setF({ ...f, callId: e.target.value })} />
          <Select aria-label={t('scorecard')} placeholder={t('scorecard')} value={f.scorecardId} onValueChange={(v) => setF({ ...f, scorecardId: v })} options={(cards.data ?? []).map((c) => ({ value: c.id, label: c.name }))} />
          <Input aria-label={t('evaluators')} placeholder={t('evaluatorsHint')} value={f.evaluators} onChange={(e) => setF({ ...f, evaluators: e.target.value })} />
        </div>
        <div><Button variant="primary" disabled={!f.name || !f.callId || !f.scorecardId} onClick={() => create.mutate(undefined)}>{t('create')}</Button></div>
      </Card>
      <Input aria-label={t('openById')} placeholder={t('openById')} value={openId} onChange={(e) => setOpenId(e.target.value.trim())} />
      {openId.length === 36 && <CalibrationView id={openId} />}
    </div>
  );
}
