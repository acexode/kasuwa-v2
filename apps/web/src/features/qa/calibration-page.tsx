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

export function CalibrationView({ id }: { id: string }) {
  const t = useTranslations('qa.calibration');
  const cal = useGet<Calibration>(`/qa/calibrations/${id}`);
  const close = useAct(() => post(`/qa/calibrations/${id}/close`), { success: t('closed') });
  if (cal.isLoading || !cal.data) return <Skeleton className="h-24" />;
  const c = cal.data;
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-center gap-2"><strong>{c.name}</strong><Tag color={c.status === 'OPEN' ? 'amber' : 'gray'}>{c.status}</Tag>
        {c.status === 'OPEN' && <Button size="sm" className="ml-auto" onClick={() => close.mutate(undefined)}>{t('close')}</Button>}</div>
      <p className="text-sm text-fg-muted">{t('pending', { count: c.pending })}</p>
      {c.report.evaluators > 0 && <p className="text-sm">{t('summary', { mean: c.report.meanScore ?? 0, sd: c.report.stdDev ?? 0, range: c.report.range ?? 0 })}</p>}
      <ul className="flex flex-col gap-1">
        {c.report.questions.map((q) => (
          <li key={q.id} data-flagged={q.flagged} className={`flex items-center gap-2 rounded px-2 py-1 text-sm ${q.flagged ? 'bg-warning-subtle' : ''}`}>
            <span className="flex-1">{q.text}</span>
            <span className="text-fg-muted">{q.values.map((v) => (v === null ? '–' : Math.round(v * 100))).join(' / ')}</span>
            {q.flagged && <Tag color="amber">{t('disagree')}</Tag>}
          </li>
        ))}
      </ul>
    </Card>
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
