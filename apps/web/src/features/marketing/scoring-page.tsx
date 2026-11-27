'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { MarketingFrame } from './chrome';
import { useMk, useMkAction } from './hooks';

type Rule = { id: string; name: string; kind: 'demographic' | 'engagement'; condition: Record<string, unknown>; eventType: string | null; points: number; maxOccurrences: number | null; isActive: boolean };
type Config = { decayHalfLifeDays: number; grades: { grade: string; min: number }[] };
const EVENTS = ['email_opened', 'email_clicked', 'form_submitted', 'page_visited', 'event_registered'] as const;

export function ScoringPage() {
  const t = useTranslations('marketing');
  const rules = useMk<Rule[]>('/marketing/scoring/rules');
  const config = useMk<Config>('/marketing/scoring/config');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'demographic' | 'engagement'>('demographic');
  const [field, setField] = useState('jobTitle');
  const [value, setValue] = useState('');
  const [event, setEvent] = useState<string>('email_opened');
  const [points, setPoints] = useState(10);
  const [max, setMax] = useState('');
  const [grades, setGrades] = useState<string | null>(null);
  const [decay, setDecay] = useState<number | null>(null);

  const add = useMkAction(() => api.post('/marketing/scoring/rules', {
    name, kind, points, ...(kind === 'demographic' ? { condition: { [field]: { eq: value } } } : { eventType: event, maxOccurrences: max ? Number(max) : undefined }),
  }), { success: t('scoring.added'), onDone: () => { setName(''); setValue(''); } });
  const del = useMkAction((id: string) => api.delete(`/marketing/scoring/rules/${id}`));
  const saveCfg = useMkAction(() => api.put('/marketing/scoring/config', {
    decayHalfLifeDays: decay ?? config.data?.decayHalfLifeDays,
    grades: (grades ?? (config.data?.grades ?? []).map((g) => `${g.grade}:${g.min}`).join(', ')).split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const [grade, min] = s.split(':'); return { grade: grade!.trim(), min: Number(min) }; }),
  }), { success: t('scoring.configSaved') });

  return (
    <MarketingFrame title={t('scoring.title')} section="scoring">
      <p className="text-sm text-fg-muted">{t('scoring.intro')}</p>
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('scoring.newRule')}</h2>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label={t('scoring.name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label={t('scoring.kind')}>{(id) => <Select id={id} value={kind} onValueChange={(k) => setKind(k as typeof kind)} options={[{ value: 'demographic', label: t('scoring.demographic') }, { value: 'engagement', label: t('scoring.engagement') }]} />}</Field>
          {kind === 'demographic' ? (
            <>
              <Field label={t('scoring.field')}>{(id) => <Input id={id} value={field} onChange={(e) => setField(e.target.value)} />}</Field>
              <Field label={t('scoring.equals')}>{(id) => <Input id={id} value={value} onChange={(e) => setValue(e.target.value)} />}</Field>
            </>
          ) : (
            <>
              <Field label={t('scoring.event')}>{(id) => <Select id={id} value={event} onValueChange={setEvent} options={EVENTS.map((e) => ({ value: e, label: t(`events.${e}`) }))} />}</Field>
              <Field label={t('scoring.maxOccurrences')}>{(id) => <Input id={id} type="number" min={1} value={max} onChange={(e) => setMax(e.target.value)} />}</Field>
            </>
          )}
          <Field label={t('scoring.points')} hint={t('scoring.pointsHint')}>{(id) => <Input id={id} type="number" value={points} onChange={(e) => setPoints(Number(e.target.value))} />}</Field>
        </div>
        <div><Button variant="primary" disabled={!name.trim()} onClick={() => add.mutate(undefined)}>{t('scoring.addRule')}</Button></div>
      </Card>

      {rules.isLoading ? <Skeleton className="h-16" /> : (
        <ul className="flex flex-col gap-2">
          {rules.data?.map((r) => (
            <li key={r.id}><Card className="flex flex-wrap items-center gap-2">
              <strong>{r.name}</strong>
              <Tag color={r.kind === 'engagement' ? 'purple' : 'blue'}>{t(`scoring.${r.kind}`)}</Tag>
              <span className="text-sm text-fg-muted">{r.kind === 'engagement' ? t(`events.${r.eventType as (typeof EVENTS)[number]}`) : JSON.stringify(r.condition)}</span>
              <Tag color={r.points >= 0 ? 'green' : 'red'}>{r.points > 0 ? `+${r.points}` : r.points}</Tag>
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => del.mutate(r.id)}>{t('scoring.delete')}</Button>
            </Card></li>
          ))}
        </ul>
      )}

      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('scoring.grades')}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('scoring.gradeList')} hint={t('scoring.gradeHint')}>{(id) => <Input id={id} value={grades ?? (config.data?.grades ?? []).map((g) => `${g.grade}:${g.min}`).join(', ')} onChange={(e) => setGrades(e.target.value)} />}</Field>
          <Field label={t('scoring.halfLife')} hint={t('scoring.halfLifeHint')}>{(id) => <Input id={id} type="number" min={1} value={decay ?? config.data?.decayHalfLifeDays ?? 30} onChange={(e) => setDecay(Number(e.target.value))} />}</Field>
        </div>
        <div><Button onClick={() => saveCfg.mutate(undefined)}>{t('scoring.saveConfig')}</Button></div>
      </Card>
    </MarketingFrame>
  );
}
